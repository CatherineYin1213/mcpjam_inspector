#!/usr/bin/env node
/**
 * Local OAuth helper for MCP servers, for use with local secret overrides
 * (server/utils/local-secret-overrides.ts).
 *
 * It signs in to a remote MCP server outside MCPJam, keeps the tokens in a
 * file on this machine, and registers that file in the local secrets file so
 * a local MCPJam build (started with MCPJAM_LOCAL_SECRETS=1) sends the token
 * when it connects. Nothing is stored in the MCPJam backend.
 *
 * Commands
 *   login   --url <mcp url> [--name <name>] [--client-id <id>]
 *           [--client-secret-env <VAR>] [--scope "<scopes>"]
 *           [--redirect-uri <uri>] [--auth-param key=value ...]
 *           [--no-resource] [--no-open]
 *   client-credentials --url <mcp url> --token-endpoint <url>
 *           --client-id <id> --client-secret-env <VAR> [--scope "<scopes>"]
 *   refresh [--name <name>] [--force] [--min-validity <seconds>]
 *           [--loop <minutes>]
 *   status
 *   check   [--url <mcp url>]   sends an initialize request, prints the status
 *   set-header --url <mcp url> --header <Name>
 *           (--value-env <VAR> | --value <non-secret>) [--prefix "Bearer "]
 *   remove  --url <mcp url>
 *
 * Common option: --secrets-file <path> (default: $MCPJAM_LOCAL_SECRETS_FILE
 * or ~/.mcpjam/local-secrets.json). Token files go in a "tokens" folder next
 * to it. Both are written with owner-only permissions.
 *
 * Secrets are never printed, and never taken as command-line values: a client
 * secret or header value is read from the environment variable you name, so
 * it does not land in shell history.
 *
 * Requires Node 18+ (global fetch). No dependencies.
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_REDIRECT_URI = "http://localhost:33418/callback";
const DEFAULT_MIN_VALIDITY_SECONDS = 600;
const CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;
const MCP_PROTOCOL_VERSION = "2025-11-25";

// ---------------------------------------------------------------- files

function expandHome(path) {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export function resolveSecretsPath(option, env = process.env) {
  const chosen = option ?? env.MCPJAM_LOCAL_SECRETS_FILE?.trim();
  return chosen
    ? resolve(expandHome(chosen))
    : join(homedir(), ".mcpjam", "local-secrets.json");
}

function writePrivateJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function readSecrets(secretsPath) {
  if (!existsSync(secretsPath)) return { servers: [] };
  const parsed = JSON.parse(readFileSync(secretsPath, "utf8"));
  if (!Array.isArray(parsed.servers)) parsed.servers = [];
  return parsed;
}

/** Same comparison as the server: origin + path without trailing slash + query. */
export function normalizeServerUrl(value) {
  try {
    const url = new URL(String(value));
    const path =
      url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
    return `${url.origin}${path}${url.search}`;
  } catch {
    return null;
  }
}

export function upsertEntry(secretsPath, url, patch) {
  const secrets = readSecrets(secretsPath);
  const key = normalizeServerUrl(url);
  let entry = secrets.servers.find((s) => normalizeServerUrl(s?.url) === key);
  if (!entry) {
    entry = { url };
    secrets.servers.push(entry);
  }
  Object.assign(entry, patch);
  writePrivateJson(secretsPath, secrets);
  return entry;
}

function tokenPathFor(secretsPath, entry) {
  const p = expandHome(entry.tokenFile);
  return isAbsolute(p) ? p : resolve(dirname(secretsPath), p);
}

export function defaultNameForUrl(url) {
  const host = new URL(url).hostname.replace(/^(mcp|api)\./, "");
  return host.split(".")[0] || "server";
}

// ---------------------------------------------------------------- HTTP

async function getJson(fetchFn, url) {
  const response = await fetchFn(url, { headers: { Accept: "application/json" } });
  if (!response.ok) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Parses `Bearer realm="x", resource_metadata="...", scope="a b"`. */
export function parseWwwAuthenticate(header) {
  const out = {};
  if (!header) return out;
  const re = /([a-zA-Z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  let match;
  while ((match = re.exec(header))) {
    out[match[1].toLowerCase()] = match[2] ?? match[3];
  }
  return out;
}

function wellKnownUrls(base, suffix) {
  const url = new URL(base);
  const path = url.pathname.replace(/\/+$/, "");
  const urls = [];
  if (path) urls.push(`${url.origin}/.well-known/${suffix}${path}`);
  urls.push(`${url.origin}/.well-known/${suffix}`);
  return urls;
}

/**
 * MCP authorization discovery: the server's 401 challenge or its protected
 * resource metadata names the authorization server, whose metadata gives the
 * endpoints.
 */
export async function discover(serverUrl, { fetchFn = fetch } = {}) {
  let challenge = {};
  let probeError;
  try {
    const probe = await fetchFn(serverUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "mcpjam-local-oauth", version: "1" },
        },
      }),
    });
    challenge = parseWwwAuthenticate(probe.headers.get("www-authenticate"));
    await probe.body?.cancel?.();
  } catch (error) {
    // Fallback: discovery continues with the well-known URLs below; the
    // probe's error is reported if those fail too.
    probeError = error;
  }

  let resourceMetadata = null;
  const prmUrls = challenge.resource_metadata
    ? [challenge.resource_metadata]
    : wellKnownUrls(serverUrl, "oauth-protected-resource");
  for (const url of prmUrls) {
    resourceMetadata = await getJson(fetchFn, url);
    if (resourceMetadata) break;
  }

  const issuer =
    resourceMetadata?.authorization_servers?.[0] ?? new URL(serverUrl).origin;
  let asMetadata = null;
  const asUrls = [
    ...wellKnownUrls(issuer, "oauth-authorization-server"),
    ...wellKnownUrls(issuer, "openid-configuration"),
    `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`,
  ];
  for (const url of [...new Set(asUrls)]) {
    asMetadata = await getJson(fetchFn, url);
    if (asMetadata?.authorization_endpoint && asMetadata?.token_endpoint) break;
    asMetadata = null;
  }
  if (!asMetadata) {
    throw new Error(
      `Could not find OAuth authorization server metadata for ${serverUrl} (issuer ${issuer})` +
        (probeError ? `; the server itself was unreachable: ${probeError.message}` : ""),
    );
  }

  return {
    issuer,
    resource: resourceMetadata?.resource ?? serverUrl,
    scope:
      challenge.scope ??
      (Array.isArray(resourceMetadata?.scopes_supported)
        ? resourceMetadata.scopes_supported.join(" ")
        : undefined),
    authorizationEndpoint: asMetadata.authorization_endpoint,
    tokenEndpoint: asMetadata.token_endpoint,
    registrationEndpoint: asMetadata.registration_endpoint,
    tokenAuthMethods: asMetadata.token_endpoint_auth_methods_supported,
  };
}

export async function registerClient(meta, redirectUri, { fetchFn = fetch } = {}) {
  if (!meta.registrationEndpoint) {
    throw new Error(
      "This server does not support dynamic client registration. Create an OAuth app with the provider and pass --client-id (and --client-secret-env if it has a secret).",
    );
  }
  const response = await fetchFn(meta.registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "MCPJam local eval",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.client_id) {
    throw new Error(
      `Client registration failed (${response.status}): ${body.error ?? ""} ${body.error_description ?? ""}`.trim(),
    );
  }
  return {
    clientId: body.client_id,
    clientSecret: body.client_secret,
    authMethod: body.token_endpoint_auth_method ?? "none",
  };
}

/** Picks how to send a client secret to the token endpoint. */
export function chooseAuthMethod(clientSecret, supported, registered) {
  if (!clientSecret) return "none";
  if (registered && registered !== "none") return registered;
  const methods = Array.isArray(supported) ? supported : ["client_secret_basic"];
  if (methods.includes("client_secret_basic")) return "client_secret_basic";
  if (methods.includes("client_secret_post")) return "client_secret_post";
  return "client_secret_basic";
}

/** Token endpoint request with the client authentication that record asks for. */
export async function tokenRequest(record, params, { fetchFn = fetch } = {}) {
  const body = new URLSearchParams(params);
  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (record.token_endpoint_auth_method === "client_secret_basic") {
    const id = encodeURIComponent(record.client_id);
    const secret = encodeURIComponent(record.client_secret);
    headers.Authorization = `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;
  } else {
    body.set("client_id", record.client_id);
    if (record.token_endpoint_auth_method === "client_secret_post") {
      body.set("client_secret", record.client_secret);
    }
  }
  const response = await fetchFn(record.token_endpoint, {
    method: "POST",
    headers,
    body,
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = Object.fromEntries(new URLSearchParams(text));
  }
  if (!response.ok || !json.access_token) {
    const reason = [json.error, json.error_description].filter(Boolean).join(": ");
    throw new Error(
      `Token request failed (${response.status})${reason ? `: ${reason}` : ""}`,
    );
  }
  return json;
}

function applyTokenResponse(record, json, now) {
  record.access_token = json.access_token;
  record.token_type = json.token_type ?? "Bearer";
  if (json.refresh_token) record.refresh_token = json.refresh_token;
  if (json.scope) record.scope = json.scope;
  if (typeof json.expires_in === "number" || /^\d+$/.test(json.expires_in ?? "")) {
    record.expires_at = now + Number(json.expires_in) * 1000;
  } else {
    delete record.expires_at;
  }
  record.obtained_at = now;
  return record;
}

// ---------------------------------------------------------------- login

function base64url(buffer) {
  return buffer.toString("base64url");
}

export function createPkce() {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function openInBrowser(url, log = console.log) {
  const command =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const child = spawn(command[0], command[1], { stdio: "ignore", detached: true });
  child.on("error", (error) =>
    log(`Could not open a browser (${error.message}); open the URL above yourself.`),
  );
  child.unref();
}

/** Waits for the provider to redirect back to redirectUri with a code. */
function waitForCallback(redirectUri, expectedState, { onListening } = {}) {
  const redirect = new URL(redirectUri);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname)) {
    throw new Error("--redirect-uri must point to localhost");
  }
  const port = Number(redirect.port || 80);
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const server = createServer((req, res) => {
      const url = new URL(req.url, redirect.origin);
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      let message;
      let outcome;
      if (error) {
        message = "Authorization was not granted. You can close this tab.";
        outcome = () =>
          rejectPromise(
            new Error(
              `Authorization failed: ${error}${url.searchParams.get("error_description") ? ` (${url.searchParams.get("error_description")})` : ""}`,
            ),
          );
      } else if (!code || state !== expectedState) {
        res.writeHead(400, { "Content-Type": "text/plain" }).end("Invalid callback.");
        return;
      } else {
        message = "Signed in. You can close this tab and return to the terminal.";
        outcome = () => resolvePromise(code);
      }
      res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(`<!doctype html><title>MCPJam local OAuth</title><p>${message}</p>`);
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        server.close();
        outcome();
      }
    });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      server.close();
      rejectPromise(new Error("Timed out waiting for the browser sign-in"));
    }, CALLBACK_TIMEOUT_MS);
    server.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(
        err.code === "EADDRINUSE"
          ? new Error(`Port ${port} is in use; pass another --redirect-uri`)
          : err,
      );
    });
    server.listen(port, redirect.hostname.replace(/^\[|\]$/g, ""), () =>
      onListening?.(),
    );
  });
}

export async function login(options, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? console.log;
  const openUrl = deps.openUrl ?? (options.open === false ? null : openInBrowser);
  const now = deps.now ?? Date.now;
  const env = deps.env ?? process.env;

  const serverUrl = new URL(options.url).href;
  const redirectUri = options.redirectUri ?? DEFAULT_REDIRECT_URI;
  const secretsPath = resolveSecretsPath(options.secretsFile, env);
  const name = options.name ?? defaultNameForUrl(serverUrl);

  log(`Discovering OAuth settings for ${serverUrl} ...`);
  const meta = await discover(serverUrl, { fetchFn });

  let client;
  if (options.clientId) {
    let clientSecret;
    if (options.clientSecretEnv) {
      clientSecret = env[options.clientSecretEnv];
      if (!clientSecret) {
        throw new Error(`Environment variable ${options.clientSecretEnv} is empty`);
      }
    }
    client = { clientId: options.clientId, clientSecret };
  } else {
    log("Registering a client with dynamic client registration ...");
    client = await registerClient(meta, redirectUri, { fetchFn });
  }

  const record = {
    name,
    server_url: serverUrl,
    resource: meta.resource,
    issuer: meta.issuer,
    token_endpoint: meta.tokenEndpoint,
    client_id: client.clientId,
    ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
    token_endpoint_auth_method: chooseAuthMethod(
      client.clientSecret,
      meta.tokenAuthMethods,
      client.authMethod,
    ),
  };

  const pkce = createPkce();
  const state = base64url(randomBytes(16));
  const authorizeUrl = new URL(meta.authorizationEndpoint);
  const scope = options.scope ?? meta.scope;
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", record.client_id);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("code_challenge", pkce.challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set("state", state);
  if (options.resource !== false) {
    authorizeUrl.searchParams.set("resource", record.resource);
  } else {
    record.send_resource = false;
  }
  if (scope) authorizeUrl.searchParams.set("scope", scope);
  // Provider-specific extras, e.g. Google's access_type=offline&prompt=consent,
  // which it needs before it issues a refresh token.
  for (const [key, value] of options.authParams ?? []) {
    authorizeUrl.searchParams.set(key, value);
  }

  const code = await waitForCallback(redirectUri, state, {
    onListening: () => {
      log(`\nOpen this URL to sign in (redirect URI: ${redirectUri}):\n${authorizeUrl.href}\n`);
      if (openUrl) {
        Promise.resolve(openUrl(authorizeUrl.href, log)).catch((error) =>
          log(`Could not open a browser (${error.message}); open the URL above yourself.`),
        );
      }
    },
  });

  const json = await tokenRequest(
    record,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier,
      ...(record.send_resource === false ? {} : { resource: record.resource }),
    },
    { fetchFn },
  );
  applyTokenResponse(record, json, now());

  const tokenFile = join("tokens", `${name}.json`);
  const tokenPath = resolve(dirname(secretsPath), tokenFile);
  writePrivateJson(tokenPath, record);
  upsertEntry(secretsPath, serverUrl, { tokenFile });

  log(`Saved token for "${name}" to ${tokenPath}`);
  log(`Registered it in ${secretsPath}`);
  log(
    record.refresh_token
      ? "A refresh token was issued; run `refresh` to renew it."
      : "No refresh token was issued; run `login` again when it expires.",
  );
  return { record, tokenPath, secretsPath };
}

// ---------------------------------------------------------------- refresh

export async function refresh(options, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? console.log;
  const now = deps.now ?? Date.now;
  const secretsPath = resolveSecretsPath(options.secretsFile, deps.env);
  const minValidityMs =
    (options.minValidity ?? DEFAULT_MIN_VALIDITY_SECONDS) * 1000;
  const results = [];
  // Several URLs can share one token file (one Google sign-in covers Docs,
  // Drive, Gmail and Calendar); renew each file once.
  const seen = new Set();

  for (const entry of readSecrets(secretsPath).servers) {
    if (!entry?.tokenFile) continue;
    const tokenPath = tokenPathFor(secretsPath, entry);
    if (seen.has(tokenPath)) continue;
    seen.add(tokenPath);
    let record;
    try {
      record = JSON.parse(readFileSync(tokenPath, "utf8"));
    } catch {
      log(`skip ${entry.url}: token file ${tokenPath} is missing or unreadable`);
      results.push({ url: entry.url, status: "unreadable" });
      continue;
    }
    const name = record.name ?? basename(tokenPath, ".json");
    if (options.name && options.name !== name) continue;

    const remaining =
      typeof record.expires_at === "number" ? record.expires_at - now() : Infinity;
    if (!options.force && remaining > minValidityMs) {
      results.push({ name, status: "fresh" });
      continue;
    }
    if (record.grant === "client_credentials") {
      try {
        const json = await tokenRequest(
          record,
          {
            grant_type: "client_credentials",
            ...(record.scope_requested ? { scope: record.scope_requested } : {}),
          },
          { fetchFn },
        );
        applyTokenResponse(record, json, now());
        writePrivateJson(tokenPath, record);
        log(`refreshed ${name}`);
        results.push({ name, status: "refreshed" });
      } catch (error) {
        log(`failed ${name}: ${error.message}`);
        results.push({ name, status: "failed", error: error.message });
      }
      continue;
    }
    if (!record.refresh_token) {
      log(`skip ${name}: no refresh token; run login again`);
      results.push({ name, status: "no_refresh_token" });
      continue;
    }
    try {
      const json = await tokenRequest(
        record,
        {
          grant_type: "refresh_token",
          refresh_token: record.refresh_token,
          ...(record.resource && record.send_resource !== false
            ? { resource: record.resource }
            : {}),
        },
        { fetchFn },
      );
      applyTokenResponse(record, json, now());
      writePrivateJson(tokenPath, record);
      log(`refreshed ${name}`);
      results.push({ name, status: "refreshed" });
    } catch (error) {
      log(`failed ${name}: ${error.message}`);
      results.push({ name, status: "failed", error: error.message });
    }
  }
  return results;
}

// ---------------------------------------------------------------- client credentials

/**
 * For servers that take a token minted from an app's client ID and secret
 * (PayPal sandbox): no browser, no refresh token. `refresh` mints a new one
 * the same way when it nears expiry.
 */
export async function clientCredentials(options, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? console.log;
  const now = deps.now ?? Date.now;
  const env = deps.env ?? process.env;
  if (!options.url || !options.tokenEndpoint || !options.clientId || !options.clientSecretEnv) {
    throw new Error(
      "client-credentials needs --url, --token-endpoint, --client-id and --client-secret-env",
    );
  }
  const clientSecret = env[options.clientSecretEnv];
  if (!clientSecret) throw new Error(`Environment variable ${options.clientSecretEnv} is empty`);
  const serverUrl = new URL(options.url).href;
  const secretsPath = resolveSecretsPath(options.secretsFile, env);
  const name = options.name ?? defaultNameForUrl(serverUrl);
  const record = {
    name,
    grant: "client_credentials",
    server_url: serverUrl,
    token_endpoint: new URL(options.tokenEndpoint).href,
    client_id: options.clientId,
    client_secret: clientSecret,
    token_endpoint_auth_method: "client_secret_basic",
    ...(options.scope ? { scope_requested: options.scope } : {}),
  };
  const json = await tokenRequest(
    record,
    { grant_type: "client_credentials", ...(options.scope ? { scope: options.scope } : {}) },
    { fetchFn },
  );
  applyTokenResponse(record, json, now());
  const tokenFile = join("tokens", `${name}.json`);
  const tokenPath = resolve(dirname(secretsPath), tokenFile);
  writePrivateJson(tokenPath, record);
  upsertEntry(secretsPath, serverUrl, { tokenFile });
  log(`Saved token for "${name}" to ${tokenPath}`);
  log(`Registered it in ${secretsPath}; \`refresh\` mints a new one before it expires.`);
  return { record, tokenPath, secretsPath };
}

// ---------------------------------------------------------------- other commands

export function status(options, deps = {}) {
  const log = deps.log ?? console.log;
  const now = deps.now ?? Date.now;
  const secretsPath = resolveSecretsPath(options.secretsFile, deps.env);
  const secrets = readSecrets(secretsPath);
  log(`Secrets file: ${secretsPath}`);
  if (secrets.servers.length === 0) log("(no servers)");
  for (const entry of secrets.servers) {
    const parts = [entry.url];
    if (entry.headers) parts.push(`headers: ${Object.keys(entry.headers).join(", ")}`);
    if (entry.tokenFile) {
      try {
        const record = JSON.parse(readFileSync(tokenPathFor(secretsPath, entry), "utf8"));
        const expiry =
          typeof record.expires_at === "number"
            ? record.expires_at > now()
              ? `expires in ${Math.round((record.expires_at - now()) / 60000)} min`
              : "EXPIRED"
            : "no expiry";
        parts.push(
          `token: ${record.name ?? entry.tokenFile} (${expiry}${record.refresh_token ? ", refreshable" : ""})`,
        );
      } catch {
        parts.push(`token file missing: ${entry.tokenFile}`);
      }
    }
    log(`- ${parts.join(" | ")}`);
  }
}

/**
 * Sends an MCP initialize request to each configured server with the headers
 * MCPJam would add, and reports the HTTP status. Values are never printed.
 */
export async function check(options, deps = {}) {
  const fetchFn = deps.fetchFn ?? fetch;
  const log = deps.log ?? console.log;
  const secretsPath = resolveSecretsPath(options.secretsFile, deps.env);
  const only = options.url ? normalizeServerUrl(options.url) : null;
  const results = [];
  for (const entry of readSecrets(secretsPath).servers) {
    if (!entry?.url || (only && normalizeServerUrl(entry.url) !== only)) continue;
    const headers = { ...(entry.headers ?? {}) };
    if (entry.tokenFile) {
      try {
        const record = JSON.parse(readFileSync(tokenPathFor(secretsPath, entry), "utf8"));
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === "authorization") delete headers[name];
        }
        if (record.access_token) headers.Authorization = `Bearer ${record.access_token}`;
      } catch {
        log(`- ${entry.url}: token file missing (${entry.tokenFile})`);
        results.push({ url: entry.url, status: "no_token_file" });
        continue;
      }
    }
    let status;
    try {
      const response = await fetchFn(entry.url, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "mcpjam-local-oauth-check", version: "1" },
          },
        }),
      });
      status = response.status;
      await response.body?.cancel?.();
    } catch (error) {
      log(`- ${entry.url}: unreachable (${error.message})`);
      results.push({ url: entry.url, status: "unreachable" });
      continue;
    }
    const verdict =
      status >= 200 && status < 300
        ? "ok"
        : status === 401 || status === 403
          ? "credentials rejected"
          : "unexpected response";
    log(`- ${entry.url}: ${status} ${verdict} (headers: ${Object.keys(headers).join(", ") || "none"})`);
    results.push({ url: entry.url, status, verdict });
  }
  if (results.length === 0) log("(no matching servers)");
  return results;
}

export function setHeader(options, deps = {}) {
  const env = deps.env ?? process.env;
  if (!options.url || !options.header || (!options.valueEnv && options.value === undefined)) {
    throw new Error("set-header needs --url, --header and --value-env (or --value for a non-secret value)");
  }
  if (options.value !== undefined && /^authorization$/i.test(options.header)) {
    throw new Error("Pass credentials through --value-env, not --value");
  }
  const value = options.value ?? env[options.valueEnv];
  if (!value) throw new Error(`Environment variable ${options.valueEnv} is empty`);
  const secretsPath = resolveSecretsPath(options.secretsFile, env);
  const secrets = readSecrets(secretsPath);
  const key = normalizeServerUrl(options.url);
  const existing = secrets.servers.find((s) => normalizeServerUrl(s?.url) === key);
  const headers = { ...(existing?.headers ?? {}) };
  headers[options.header] = `${options.prefix ?? ""}${value}`;
  upsertEntry(secretsPath, options.url, { headers });
  (deps.log ?? console.log)(`Set ${options.header} for ${options.url} in ${secretsPath}`);
}

export function removeEntry(options, deps = {}) {
  const secretsPath = resolveSecretsPath(options.secretsFile, deps.env);
  const secrets = readSecrets(secretsPath);
  const key = normalizeServerUrl(options.url);
  const before = secrets.servers.length;
  secrets.servers = secrets.servers.filter((s) => normalizeServerUrl(s?.url) !== key);
  writePrivateJson(secretsPath, secrets);
  (deps.log ?? console.log)(
    before === secrets.servers.length
      ? `No entry for ${options.url}`
      : `Removed ${options.url} (its token file, if any, was left in place)`,
  );
}

// ---------------------------------------------------------------- CLI

const FLAG_NAMES = {
  "--url": "url",
  "--name": "name",
  "--client-id": "clientId",
  "--client-secret-env": "clientSecretEnv",
  "--scope": "scope",
  "--redirect-uri": "redirectUri",
  "--secrets-file": "secretsFile",
  "--min-validity": "minValidity",
  "--loop": "loop",
  "--header": "header",
  "--value-env": "valueEnv",
  "--prefix": "prefix",
  "--value": "value",
  "--token-endpoint": "tokenEndpoint",
};

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--no-open") options.open = false;
    else if (arg === "--no-resource") options.resource = false;
    else if (arg === "--auth-param" && i + 1 < rest.length) {
      const raw = rest[++i];
      const eq = raw.indexOf("=");
      if (eq <= 0) throw new Error("--auth-param takes key=value");
      (options.authParams ??= []).push([raw.slice(0, eq), raw.slice(eq + 1)]);
    }
    else if (arg === "--force") options.force = true;
    else if (arg === "--client-secret") {
      throw new Error(
        "Pass the client secret through an environment variable: --client-secret-env <VAR>",
      );
    } else if (FLAG_NAMES[arg] && i + 1 < rest.length) {
      options[FLAG_NAMES[arg]] = rest[++i];
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`);
    }
  }
  for (const key of ["minValidity", "loop"]) {
    if (options[key] !== undefined) {
      const n = Number(options[key]);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`--${key} must be a positive number`);
      options[key] = n;
    }
  }
  return { command, options };
}

const USAGE = `Usage: node scripts/local-oauth.mjs <command> [options]

  login      --url <mcp url> [--name <name>] [--client-id <id>]
             [--client-secret-env <VAR>] [--scope "<scopes>"]
             [--redirect-uri <uri>] [--auth-param key=value ...]
             [--no-resource] [--no-open]
  client-credentials --url <mcp url> --token-endpoint <url> --client-id <id>
             --client-secret-env <VAR> [--name <name>] [--scope "<scopes>"]
  refresh    [--name <name>] [--force] [--min-validity <seconds>] [--loop <minutes>]
  status
  check      [--url <mcp url>]   (sends an initialize request; prints HTTP status)
  set-header --url <mcp url> --header <Name> (--value-env <VAR> | --value <non-secret>)
             [--prefix "Bearer "]
  remove     --url <mcp url>

  All commands accept --secrets-file <path>.
  Default redirect URI: ${DEFAULT_REDIRECT_URI}`;

async function main(argv) {
  const { command, options } = parseArgs(argv);
  switch (command) {
    case "login":
      if (!options.url) throw new Error("login needs --url");
      await login(options);
      return;
    case "refresh":
      if (options.loop) {
        for (;;) {
          await refresh(options);
          await new Promise((r) => setTimeout(r, options.loop * 60 * 1000));
        }
      }
      if ((await refresh(options)).some((r) => r.status === "failed")) {
        process.exitCode = 1;
      }
      return;
    case "status":
      status(options);
      return;
    case "set-header":
      setHeader(options);
      return;
    case "check": {
      const results = await check(options);
      if (results.some((r) => r.verdict !== "ok")) process.exitCode = 1;
      return;
    }
    case "client-credentials":
      await clientCredentials(options);
      return;
    case "remove":
      if (!options.url) throw new Error("remove needs --url");
      removeEntry(options);
      return;
    default:
      console.log(USAGE);
      process.exitCode = command ? 1 : 0;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}
