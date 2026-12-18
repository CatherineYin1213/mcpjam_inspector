/**
 * Small helpers shared by environment adapters: reading MCP tool results and
 * checking the developer's local MCP credential.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { HOSTED_MODE } from "../config.js";
import { withLocalSecretHeaders } from "../utils/local-secret-overrides.js";

const execFileAsync = promisify(execFile);

/** The text of a tool result, parsed as JSON when it is JSON. */
export function toolResultValue(result: unknown): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> })
    ?.content;
  const text = content?.find((part) => part.type === "text")?.text;
  if (text === undefined) return result;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Auth headers for a remote MCP server from `~/.mcpjam/local-secrets.json`. */
export function localAuthHeaders(url: string): Record<string, string> {
  return withLocalSecretHeaders(url, {}, { hostedMode: HOSTED_MODE });
}

/** Why the inspector cannot use the local credential for `url`, or null. */
export function localCredentialProblem(url: string, product: string): string | null {
  if (HOSTED_MODE) return "Runs only in a local build.";
  if (process.env.MCPJAM_LOCAL_SECRETS !== "1") {
    return `Start the inspector with npm run dev:eval (or scripts/bootstrap-local.sh) so it can read your ${product} credential.`;
  }
  if (!localAuthHeaders(url).Authorization) {
    return `No local ${product} credential for ${url}. Run npm run eval:setup (see docs/local-secrets.md).`;
  }
  return null;
}

/**
 * Throws when an MCP tool reports failure in its result (`isError`) instead of
 * throwing, so a failed write is never mistaken for a successful one.
 */
export function assertToolOk(tool: string, result: unknown): unknown {
  if ((result as { isError?: boolean } | null)?.isError) {
    const value = toolResultValue(result);
    const message =
      (value as { message?: unknown } | null)?.message ??
      (typeof value === "string" ? value : JSON.stringify(value));
    throw new Error(`${tool} failed: ${String(message).slice(0, 300)}`);
  }
  return result;
}

/** Reads `~/.mcpjam/eval.env` (overridden by `process.env`) for seed/snapshot adapters. */
export function loadEvalEnv(): Record<string, string> {
  const mcpjam = process.env.MCPJAM_HOME?.trim() || join(homedir(), ".mcpjam");
  const envFile = process.env.MCPJAM_EVAL_ENV?.trim() || join(mcpjam, "eval.env");
  const out: Record<string, string> = {};
  if (existsSync(envFile)) {
    for (const raw of readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const eq = line.indexOf("=");
      const key = line.slice(0, eq).trim().replace(/^export\s+/, "").trim();
      let val = line.slice(eq + 1).trim();
      if (val.length >= 2 && val[0] === val[val.length - 1] && (val[0] === '"' || val[0] === "'")) {
        val = val.slice(1, -1);
      }
      if (key && val) out[key] = val;
    }
  }
  for (const [k, v] of Object.entries(process.env)) {
    if (v && /^[A-Z0-9_]+$/.test(k)) out[k] = v;
  }
  return out;
}

/** Strips query parameters such as `?readonly=true` / `?read_only=true` from Postgres MCP URLs. */
export function writableUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.searchParams.delete("readonly");
  parsed.searchParams.delete("read_only");
  return parsed.toString();
}

/** Replaces the password in `postgres://user:password@host/db` URLs; keeps user, host and database. */
export function redactConnectionPasswords(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/[^:/@\s"']+:)[^@\s"']+@/gi, "$1<redacted>@");
}

/**
 * Pins the hosted Neon MCP to one project (`?projectId=`).
 * An unscoped `https://mcp.neon.tech/mcp` connection publishes every project
 * the API key can see. MCPMark grades only the database in `NEON_DATABASE_URL`
 * (the WorkBench project, after `pg_restore` of the task category). Agents that
 * write the same-named database on another project fail verification.
 */
export function neonMcpProjectUrl(rawUrl: string, projectId: string): string {
  const id = projectId.trim();
  if (!id) throw new Error("Neon project id is empty");
  const parsed = new URL(writableUrl(rawUrl));
  const existing = parsed.searchParams.get("projectId");
  if (existing && existing !== id) {
    throw new Error(
      `NEON_MCP_URL is scoped to project ${existing}, which does not match NEON_PROJECT_ID ${id}`,
    );
  }
  parsed.searchParams.set("projectId", id);
  return parsed.toString();
}

/**
 * Auth headers for writable Postgres MCP connections (`https://mcp.neon.tech/mcp`,
 * `https://mcp.supabase.com/mcp`): checks the writable URL in local secrets, falls
 * back to the readonly entry written by `scripts/eval-setup.mjs`, then `eval.env`.
 */
export function postgresMcpAuthHeaders(
  writableTargetUrl: string,
  readonlyFallbackUrl: string,
  apiKeyEnv: string,
  evalEnv: Record<string, string> = loadEvalEnv(),
): Record<string, string> {
  const direct = localAuthHeaders(writableTargetUrl);
  if (direct.Authorization) return direct;
  const readonlyEntry = localAuthHeaders(readonlyFallbackUrl);
  if (readonlyEntry.Authorization) return readonlyEntry;
  if (HOSTED_MODE) return direct;
  const key = evalEnv[apiKeyEnv]?.trim();
  return key ? { Authorization: `Bearer ${key}` } : direct;
}

/** Runs `examples/evals/g2o-bench/scripts/seed_env.py --apply` for one or more servers. */
export async function runSeedReset(args: {
  benchDir: string;
  servers: string[];
  prune?: boolean;
  category?: string;
}): Promise<string> {
  const script = join(args.benchDir, "scripts", "seed_env.py");
  const cmdArgs = [script, "--apply", ...args.servers];
  if (args.prune) cmdArgs.push("--prune");
  if (args.category) cmdArgs.push("--category", args.category);
  const { stdout, stderr } = await execFileAsync(
    process.env.PYTHON?.trim() || "python3",
    cmdArgs,
    { timeout: 900_000, maxBuffer: 8 * 1024 * 1024 },
  );
  return (stdout || stderr).trim();
}

const ISSUE_KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;

/** Issue keys like `G2O-12` found in the given strings. */
export function issueKeysIn(values: unknown[]): string[] {
  const keys = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const match of value.match(ISSUE_KEY) ?? []) keys.add(match);
  }
  return [...keys];
}
