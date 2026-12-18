/**
 * Zero-cycle local Antigravity CLI constants, resolution, and single-turn print
 * runner used by both `llm.ts` (for keyless auxiliary calls) and `antigravity.ts`
 * (for ACP agent sessions).
 */
import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import {
  agentCliDefinition,
  buildAgentCliEnv,
  resolveAgentCli,
  type ResolvedAgentCli,
} from "../utils/agent-sessions/agent-registry.js";

/** Prefix that routes a simulated-user or auxiliary model through the local Antigravity CLI (`agy`). */
export const ANTIGRAVITY_CLI_PREFIX = "antigravity/";
export const ANTIGRAVITY_DEFAULT_MODEL = "gemini-4-hydrogen";
export const ANTIGRAVITY_AUX_DEFAULT_MODEL = "gemini-4-hydrogen";
export const ANTIGRAVITY_THOUGHT_LEVELS = ["low", "medium", "high", "xhigh"] as const;
export type AntigravityThoughtLevel = (typeof ANTIGRAVITY_THOUGHT_LEVELS)[number];

/**
 * One agent turn. 180 s cut off PostgreSQL and LitSearch trials mid-work and
 * 600 s still timed out Hugging Face trials, so the limit is set well above a
 * finished trial; the step cap bounds a runaway turn. Reports compare models
 * with a 180 s cut taken from each trial's latency.
 */
export const ANTIGRAVITY_TURN_TIMEOUT_MS = 1_200_000;
/** Tool results kept on a Carbon trial so a later audit can see the database the SQL hit. */
export const CARBON_TRACE_PREVIEW_LIMIT = 16_000;

export function isGemini4Carbon(model: string): boolean {
  return (model.trim().split("/").pop() ?? "") === "gemini-4-carbon";
}

export function antigravityTracePreviewLimit(model: string): number {
  return isGemini4Carbon(model) ? CARBON_TRACE_PREVIEW_LIMIT : 400;
}

const execFileAsync = promisify(execFile);
const AUX_PROMPT_TIMEOUT_MS = 90_000;

function isExecutable(filePath: string): boolean {
  try {
    if (!statSync(filePath).isFile()) return false;
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Resolves the local `agy` executable, honoring `G2O_AGY_BIN` when set. */
export function resolveAntigravityCli(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedAgentCli | null {
  const override = env.G2O_AGY_BIN?.trim();
  if (override) {
    if (isAbsolute(override) && isExecutable(override)) {
      return { definition: agentCliDefinition("antigravity"), executable: override };
    }
    return null;
  }
  return resolveAgentCli("antigravity", env);
}

type AgyPrintJson = {
  status?: string;
  response?: string;
  error?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
};

/**
 * Runs a single text/JSON prompt through the local `agy` CLI (`--output-format json`)
 * using the user's local Antigravity Google sign-in — no API keys required.
 * Used for G2O Swarm auxiliary calls (persona, judge, classifier, summary, flow)
 * when running in pure local mode.
 */
export async function runAntigravityPrompt(args: {
  model: string;
  system: string;
  prompt: string;
  effort?: AntigravityThoughtLevel;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const env = args.env ?? process.env;
  const resolved = resolveAntigravityCli(env);
  if (!resolved) {
    throw new Error(
      `Antigravity CLI (agy) is not installed. ${agentCliDefinition("antigravity").installHint}`,
    );
  }
  const model = args.model.trim().replace(/^google\//i, "") || ANTIGRAVITY_AUX_DEFAULT_MODEL;
  const effort = args.effort ?? "low";
  const timeoutMs = args.timeoutMs ?? AUX_PROMPT_TIMEOUT_MS;
  const timeoutSec = Math.max(10, Math.ceil(timeoutMs / 1000));
  const combinedPrompt = [
    args.system.trim() ? `System instructions:\n${args.system.trim()}` : "",
    "Do not call any tools, run commands, or read/write files. Answer directly from the text below.",
    args.prompt.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");

  const cwd = await mkdtemp(join(tmpdir(), "g2o-agy-prompt-"));
  try {
    const { stdout } = await execFileAsync(
      resolved.executable,
      [
        "--model",
        model,
        "--effort",
        effort,
        "--output-format",
        "json",
        "--disable-slash-commands",
        "--print-timeout",
        `${timeoutSec}s`,
        "-p",
        combinedPrompt,
      ],
      {
        cwd,
        env: buildAgentCliEnv(env),
        maxBuffer: 8 * 1024 * 1024,
        timeout: timeoutMs + 5_000,
      },
    );
    const jsonStart = stdout.indexOf("{");
    const jsonEnd = stdout.lastIndexOf("}");
    if (jsonStart < 0 || jsonEnd <= jsonStart) {
      throw new Error("Antigravity CLI did not return a JSON payload.");
    }
    const parsed = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1)) as AgyPrintJson;
    if (parsed.status && parsed.status !== "SUCCESS") {
      throw new Error(parsed.error || `Antigravity CLI failed (${parsed.status}).`);
    }
    return {
      text: parsed.response ?? "",
      inputTokens: parsed.usage?.input_tokens ?? 0,
      outputTokens: parsed.usage?.output_tokens ?? 0,
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
