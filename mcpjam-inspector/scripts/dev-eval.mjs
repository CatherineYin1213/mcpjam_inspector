#!/usr/bin/env node
/**
 * Starts the dev server with the team's eval MCP servers preloaded.
 *
 *   npm run dev:eval                 # uses eval-servers.json
 *   npm run dev:eval -- my-list.json # another list
 *
 * It turns on local secret overrides (MCPJAM_LOCAL_SECRETS=1) and passes the
 * server list to the dev server (MCP_CONFIG_DATA), which adds and connects
 * each server with Authentication: None once you are signed in. Credentials
 * come only from your own ~/.mcpjam/local-secrets.json (see
 * docs/local-secrets.md); the list holds names and URLs, never secrets.
 *
 * A server with no local credential is saved without connecting, and a
 * warning names it, so a missing token shows here rather than as a 401 in the
 * UI. Run `npm run eval:setup` to add credentials. A server that needs none
 * can say so with "localAuth": false. "autoConnect": false always saves a
 * server without connecting it at startup.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeServerUrl, readSecrets, resolveSecretsPath } from "./local-oauth.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Checks a server list against the secrets file; never reads values. */
export function planEvalServers(config, secrets) {
  const servers = config?.mcpServers;
  if (!servers || typeof servers !== "object" || Object.keys(servers).length === 0) {
    throw new Error('The server list needs a non-empty "mcpServers" object');
  }
  const configured = new Set(
    (secrets?.servers ?? []).map((s) => normalizeServerUrl(s?.url)).filter(Boolean),
  );
  const warnings = [];
  const mcpServers = {};
  for (const [name, server] of Object.entries(servers)) {
    if (!server?.url && !server?.command) {
      throw new Error(`Server "${name}" needs a url (or a command for stdio)`);
    }
    if (server.headers) {
      throw new Error(
        `Server "${name}" has headers in the list; keep credentials in ~/.mcpjam/local-secrets.json`,
      );
    }
    const { localAuth, ...rest } = server;
    mcpServers[name] = rest;
    if (
      server.url &&
      localAuth !== false &&
      server.autoConnect !== false &&
      !configured.has(normalizeServerUrl(server.url))
    ) {
      mcpServers[name] = { ...rest, autoConnect: false };
      warnings.push(`${name}: no local credential for ${server.url}; saved, not connected (run npm run eval:setup)`);
    }
  }
  return { configData: { mcpServers }, warnings };
}

function main() {
  const listPath = resolve(process.argv[2] ?? resolve(root, "eval-servers.json"));
  const config = JSON.parse(readFileSync(listPath, "utf8"));
  const secretsPath = resolveSecretsPath(undefined);
  const { configData, warnings } = planEvalServers(config, readSecrets(secretsPath));

  const names = Object.entries(configData.mcpServers).map(([name, s]) =>
    s.autoConnect === false ? `${name} (saved, not connected)` : name,
  );
  console.log(`Eval servers from ${listPath}: ${names.join(", ")}`);
  for (const warning of warnings) console.warn(`  warning: ${warning}`);

  const child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "dev"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      MCPJAM_LOCAL_SECRETS: "1",
      MCP_CONFIG_DATA: JSON.stringify(configData),
    },
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}
