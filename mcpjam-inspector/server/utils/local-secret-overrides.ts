/**
 * Local secret overrides: a development-only way to send credentials to an
 * HTTP MCP server without storing them in the MCPJam backend.
 *
 * WHY. Some Convex deployments used for local development cannot store
 * secrets (envelope encryption is off), so saving a client secret, a bearer
 * header or an OAuth token fails there. This module lets a local build read
 * those values from a file on the developer's machine instead, and attach
 * them as request headers when it connects.
 *
 * HOW IT IS ENABLED. Only when `MCPJAM_LOCAL_SECRETS=1` is set AND the server
 * is not in hosted mode. The file defaults to `~/.mcpjam/local-secrets.json`;
 * `MCPJAM_LOCAL_SECRETS_FILE` points elsewhere. Nothing changes when the flag
 * is unset.
 *
 * FILE SHAPE.
 *   {
 *     "servers": [
 *       { "url": "https://mcp.linear.app/mcp",
 *         "headers": { "Authorization": "Bearer lin_api_..." } },
 *       { "url": "https://mcp.notion.com/mcp",
 *         "tokenFile": "tokens/notion.json" }
 *     ]
 *   }
 * `tokenFile` is written by `scripts/local-oauth.mjs` (relative paths resolve
 * against the secrets file's folder). Its `access_token` is sent as
 * `Authorization: Bearer ...` and wins over a static Authorization header.
 *
 * The file is read on every connect, so a refreshed token is picked up
 * without a restart. Values are never logged; only header names are.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

export const LOCAL_SECRETS_FLAG_ENV = "MCPJAM_LOCAL_SECRETS";
export const LOCAL_SECRETS_FILE_ENV = "MCPJAM_LOCAL_SECRETS_FILE";

export interface LocalSecretEntry {
  url: string;
  headers?: Record<string, string>;
  tokenFile?: string;
}

export interface LocalSecretOptions {
  hostedMode: boolean;
  env?: Record<string, string | undefined>;
  now?: number;
  warn?: (message: string, context?: Record<string, unknown>) => void;
}

export function defaultLocalSecretsPath(): string {
  return join(homedir(), ".mcpjam", "local-secrets.json");
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export function localSecretsEnabled(options: LocalSecretOptions): boolean {
  const env = options.env ?? process.env;
  return !options.hostedMode && env[LOCAL_SECRETS_FLAG_ENV] === "1";
}

export function localSecretsPath(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env[LOCAL_SECRETS_FILE_ENV]?.trim();
  return configured ? resolve(expandHome(configured)) : defaultLocalSecretsPath();
}

/**
 * Compares server URLs by origin, path (without a trailing slash) and query,
 * so `https://mcp.example.com/mcp/` matches `https://MCP.example.com/mcp`.
 * The query is kept because it can change what a server exposes
 * (for example `?readonly=true`).
 */
export function normalizeServerUrl(value: string | URL): string | null {
  try {
    const url = new URL(String(value));
    const path =
      url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
    return `${url.origin}${path}${url.search}`;
  } catch {
    return null;
  }
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

/**
 * Headers to add for `serverUrl`, or `undefined` when the feature is off, the
 * file is missing or unreadable, or no entry matches. Never throws: a broken
 * file must not turn every connect into a server error, so problems are
 * reported through `warn` and the connect goes ahead without the overlay.
 */
export function localSecretHeadersFor(
  serverUrl: string | URL,
  options: LocalSecretOptions,
): Record<string, string> | undefined {
  if (!localSecretsEnabled(options)) return undefined;
  const warn = options.warn ?? (() => {});
  const target = normalizeServerUrl(serverUrl);
  if (!target) return undefined;

  const secretsPath = localSecretsPath(options.env ?? process.env);
  let config: unknown;
  try {
    config = readJson(secretsPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    warn(
      code === "ENOENT"
        ? "Local secrets are enabled but the file does not exist"
        : "Local secrets file could not be read",
      { path: secretsPath, ...(code ? { code } : {}) },
    );
    return undefined;
  }

  const servers = (config as { servers?: unknown })?.servers;
  if (!Array.isArray(servers)) {
    warn("Local secrets file has no \"servers\" array", { path: secretsPath });
    return undefined;
  }

  const entry = servers.find(
    (candidate): candidate is LocalSecretEntry =>
      typeof candidate === "object" &&
      candidate !== null &&
      typeof (candidate as LocalSecretEntry).url === "string" &&
      normalizeServerUrl((candidate as LocalSecretEntry).url) === target,
  );
  if (!entry) return undefined;

  const headers: Record<string, string> = {};
  if (entry.headers !== undefined) {
    if (!isStringRecord(entry.headers)) {
      warn("Local secrets entry has non-string header values; ignoring them", {
        url: target,
      });
    } else {
      Object.assign(headers, entry.headers);
    }
  }

  if (typeof entry.tokenFile === "string" && entry.tokenFile.trim()) {
    const tokenPath = expandHome(entry.tokenFile.trim());
    const resolvedTokenPath = isAbsolute(tokenPath)
      ? tokenPath
      : resolve(dirname(secretsPath), tokenPath);
    try {
      const token = readJson(resolvedTokenPath) as {
        access_token?: unknown;
        expires_at?: unknown;
      };
      if (typeof token?.access_token !== "string" || !token.access_token) {
        warn("Local token file has no access_token", {
          url: target,
          path: resolvedTokenPath,
        });
      } else {
        // Header names are case-insensitive; drop any static Authorization so
        // the token is the only one sent.
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === "authorization") delete headers[name];
        }
        headers.Authorization = `Bearer ${token.access_token}`;
        const now = options.now ?? Date.now();
        if (typeof token.expires_at === "number" && token.expires_at <= now) {
          warn(
            "Local OAuth token has expired; run `node scripts/local-oauth.mjs refresh`",
            { url: target, path: resolvedTokenPath },
          );
        }
      }
    } catch (error) {
      warn("Local token file could not be read", {
        url: target,
        path: resolvedTokenPath,
        code: (error as NodeJS.ErrnoException)?.code,
      });
    }
  }

  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * `base` with the local secret headers for `serverUrl` laid over it. Returns
 * `base` itself (same object) when nothing applies. Logs the header names,
 * never the values, when it adds any.
 */
export function withLocalSecretHeaders(
  serverUrl: string | URL,
  base: Record<string, string>,
  options: LocalSecretOptions & {
    info?: (message: string, context?: Record<string, unknown>) => void;
  },
): Record<string, string> {
  const local = localSecretHeadersFor(serverUrl, options);
  if (!local) return base;
  options.info?.("Applying local secret headers", {
    url: normalizeServerUrl(serverUrl),
    headerNames: Object.keys(local),
  });
  const merged = { ...base };
  // Replace case-insensitively so a stored "authorization" cannot ride along
  // next to the local "Authorization".
  for (const name of Object.keys(local)) {
    for (const existing of Object.keys(merged)) {
      if (existing.toLowerCase() === name.toLowerCase()) delete merged[existing];
    }
  }
  return Object.assign(merged, local);
}
