/**
 * Runs the developer's local `claude` CLI headless, on its own sign-in (a
 * Claude subscription or a Console login). The benchmark and judge
 * credentials are never passed to it.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Prefix that sends a simulated-user model through the local Claude Code CLI. */
export const CLAUDE_CODE_PREFIX = "claude-code/";

export type ClaudeCliResult = {
  text: string;
  sessionId?: string;
  models: string[];
  usage: { inputTokens: number; outputTokens: number };
};

function cliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "LANG",
    "CLAUDE_CONFIG_DIR",
    "USERPROFILE",
    "SystemRoot",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Reads the single JSON object `claude -p --output-format json` prints. */
export function parseClaudeResult(stdout: string): ClaudeCliResult & { isError: boolean } {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Claude Code printed no result.");
  const raw = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
  const usage = (raw.usage ?? {}) as Record<string, unknown>;
  const modelUsage = raw.modelUsage && typeof raw.modelUsage === "object" ? raw.modelUsage : {};
  return {
    text: typeof raw.result === "string" ? raw.result : "",
    isError: raw.is_error === true,
    sessionId: typeof raw.session_id === "string" ? raw.session_id : undefined,
    models: Object.keys(modelUsage),
    usage: {
      inputTokens:
        num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens),
      outputTokens: num(usage.output_tokens),
    },
  };
}

/** Runs one `claude -p` call with `input` on stdin and returns its result. */
export function runClaude(args: {
  flags: string[];
  input: string;
  cwd: string;
  signal: AbortSignal;
}): Promise<ClaudeCliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.G2O_CLAUDE_BIN?.trim() || "claude", ["-p", "--output-format", "json", ...args.flags], {
      cwd: args.cwd,
      env: cliEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const onAbort = () => child.kill("SIGTERM");
    args.signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error: NodeJS.ErrnoException) => {
      args.signal.removeEventListener("abort", onAbort);
      reject(
        error.code === "ENOENT"
          ? new Error("Could not start Claude Code. Install it and run claude auth login.")
          : error,
      );
    });
    child.on("close", (code) => {
      args.signal.removeEventListener("abort", onAbort);
      if (args.signal.aborted) return reject(args.signal.reason);
      try {
        const result = parseClaudeResult(stdout);
        if (result.isError) throw new Error(`Claude Code: ${result.text || "the turn failed"}`);
        resolve(result);
      } catch (error) {
        const tail = stderr.trim().split("\n").slice(-3).join(" ");
        reject(code ? new Error(tail || `Claude Code exited with code ${code}.`) : error);
      }
    });
    child.stdin.end(args.input);
  });
}

/** Fails early when the local CLI is signed out or will not run `model` as asked. */
export async function checkClaudeModel(model: string, signal: AbortSignal): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), "g2o-claude-check-"));
  try {
    const result = await runClaude({
      flags: ["--model", model, "--tools", "", "--no-session-persistence", "--max-turns", "1"],
      input: "Reply with OK.",
      cwd,
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    if (result.models.length && !result.models.some((used) => used.startsWith(model))) {
      throw new Error(`Claude Code ran ${result.models.join(", ")} instead of ${model}.`);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** One tool-free completion for the simulated user, with `system` replacing the default prompt. */
export async function claudeCompletion(args: {
  model: string;
  system: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<ClaudeCliResult> {
  const cwd = await mkdtemp(join(tmpdir(), "g2o-claude-"));
  try {
    return await runClaude({
      flags: [
        "--model",
        args.model,
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--max-turns",
        "1",
        "--system-prompt",
        args.system,
      ],
      input: args.prompt,
      cwd,
      signal: AbortSignal.any([args.signal ?? new AbortController().signal, AbortSignal.timeout(120_000)]),
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
