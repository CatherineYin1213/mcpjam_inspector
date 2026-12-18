/**
 * Runs the developer's local `codex` CLI headless (`codex exec --json`) on its
 * own sign-in for G2O Swarm auxiliary calls (such as simulated-user turns).
 * Benchmark and judge credentials are never passed to the subprocess.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Prefix that sends a simulated-user or auxiliary model through the local Codex CLI. */
export const CODEX_CLI_PREFIX = "codex/";

export type CodexCliResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
};

const ALLOWED_ENV_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "LANG",
  "CODEX_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "USERPROFILE",
  "SystemRoot",
] as const;

function cliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ALLOWED_ENV_KEYS) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Parses NDJSON events printed by `codex exec --json`. */
export function parseCodexExecOutput(stdout: string): CodexCliResult {
  let finalText = "";
  let lastMessage = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let errorMessage: string | null = null;

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = event.type;
    if (type === "item.completed" && event.item && typeof event.item === "object") {
      const item = event.item as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") {
        lastMessage = item.text;
        if (item.phase === "final_answer") finalText = item.text;
      }
    } else if (type === "turn.completed" && event.usage && typeof event.usage === "object") {
      const usage = event.usage as Record<string, unknown>;
      inputTokens += num(usage.input_tokens);
      outputTokens += num(usage.output_tokens);
    } else if (type === "error" || type === "turn.failed") {
      const errObj = event.error as Record<string, unknown> | undefined;
      const msg =
        (typeof event.message === "string" && event.message) ||
        (typeof errObj?.message === "string" && errObj.message) ||
        "Codex CLI turn failed.";
      errorMessage = msg;
    }
  }

  const text = (finalText || lastMessage).trim();
  if (errorMessage && !text) throw new Error(errorMessage);
  if (!text) throw new Error("Codex CLI printed no assistant message.");
  return { text, inputTokens, outputTokens };
}

/** Runs one non-interactive text completion via `codex exec --json`. */
export async function codexCompletion(args: {
  model: string;
  system: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<CodexCliResult> {
  const model = args.model.startsWith(CODEX_CLI_PREFIX)
    ? args.model.slice(CODEX_CLI_PREFIX.length).trim()
    : args.model.trim();
  if (!model) throw new Error("Codex CLI model id is empty.");

  const cwd = await mkdtemp(join(tmpdir(), "g2o-codex-user-"));
  const combinedPrompt = args.system.trim()
    ? `System instructions:\n${args.system.trim()}\n\nUser prompt:\n${args.prompt}`
    : args.prompt;

  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        "codex",
        [
          "exec",
          "--json",
          "--ephemeral",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "-m",
          model,
          "-",
        ],
        { cwd, env: cliEnv(), stdio: ["pipe", "pipe", "pipe"] },
      );

      let out = "";
      let err = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        out += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        err += chunk;
      });

      const onAbort = () => {
        child.kill("SIGTERM");
        reject(new Error("Codex CLI completion aborted."));
      };
      if (args.signal) {
        if (args.signal.aborted) {
          onAbort();
          return;
        }
        args.signal.addEventListener("abort", onAbort, { once: true });
      }

      child.on("error", (spawnErr) => {
        args.signal?.removeEventListener("abort", onAbort);
        reject(
          new Error(
            `Failed to run local codex CLI (${spawnErr.message}). Install Codex CLI and sign in first.`,
          ),
        );
      });
      child.on("close", (code) => {
        args.signal?.removeEventListener("abort", onAbort);
        if (code !== 0 && !out.includes('"agent_message"')) {
          reject(
            new Error(
              `Codex CLI exited with code ${code ?? "null"}: ${err.trim().slice(0, 300) || "no output"}`,
            ),
          );
          return;
        }
        resolve(out);
      });

      child.stdin.end(combinedPrompt);
    });

    return parseCodexExecOutput(stdout);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
