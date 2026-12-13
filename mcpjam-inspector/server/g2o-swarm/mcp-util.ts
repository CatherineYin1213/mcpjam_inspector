/**
 * Small helpers shared by environment adapters: reading MCP tool results and
 * checking the developer's local MCP credential.
 */
import { HOSTED_MODE } from "../config.js";
import { withLocalSecretHeaders } from "../utils/local-secret-overrides.js";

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
