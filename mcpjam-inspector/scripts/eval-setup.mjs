#!/usr/bin/env node
/**
 * One-command credential setup for the eval MCP servers (local dev only).
 *
 * Reads credentials from a private env file outside the repo
 * (~/.mcpjam/eval.env, or $MCPJAM_EVAL_ENV) and writes them into the local
 * secrets file with scripts/local-oauth.mjs, using the way that needs the
 * fewest sign-ins for each server:
 *
 *   - Key or token servers (GitHub, Jira, Linear, Neon, Supabase, Stripe,
 *     Paddle, Cloudflare, and optional keys for Hugging Face and Exa): set
 *     as headers, no browser.
 *   - Google (Docs, Drive, Sheets, Gmail, Calendar): one browser sign-in
 *     covers all five servers.
 *   - Notion and Slack (and Linear without an API key): one browser sign-in
 *     each. Slack has no dynamic client registration, so it signs in
 *     with the team Slack app's client ID and secret.
 *
 * A valid or refreshable token is reused, so a browser opens only when there
 * is none (normally once per machine). Servers with no credential in the
 * file are skipped.
 *
 * Usage:
 *   node scripts/eval-setup.mjs --init        create the env file template
 *   node scripts/eval-setup.mjs               set up everything
 *   node scripts/eval-setup.mjs --no-login    never open a browser
 *   node scripts/eval-setup.mjs --only a,b    only these servers (ids below)
 *
 * Credential values are never printed or written to the repo.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  check,
  login,
  refresh,
  removeEntry,
  resolveSecretsPath,
  setHeader,
  upsertEntry,
} from "./local-oauth.mjs";

const G = "https://www.googleapis.com/auth/";

/**
 * Servers whose credential is a key or token sent as a header. `env` names
 * the eval.env entries it needs; `optional` servers also work without one.
 */
export const HEADER_SERVERS = [
  {
    id: "github",
    url: "https://api.githubcopilot.com/mcp/",
    env: ["GITHUB_PAT"],
    extra: { "X-MCP-Readonly": "true" },
  },
  {
    id: "jira",
    url: "https://mcp.atlassian.com/v2/mcp?tools=all",
    env: ["JIRA_EMAIL", "JIRA_API_TOKEN"],
    prefix: "Basic ",
    value: (c) => Buffer.from(`${c.JIRA_EMAIL}:${c.JIRA_API_TOKEN}`).toString("base64"),
  },
  // A token file from an earlier Linear sign-in would override the header.
  { id: "linear", url: "https://mcp.linear.app/mcp", env: ["LINEAR_API_KEY"], replace: true },
  { id: "neon", url: "https://mcp.neon.tech/mcp?readonly=true", env: ["NEON_API_KEY"] },
  {
    id: "supabase",
    url: "https://mcp.supabase.com/mcp?read_only=true",
    env: ["SUPABASE_ACCESS_TOKEN"],
  },
  { id: "stripe", url: "https://mcp.stripe.com", env: ["STRIPE_AGENT_KEY"] },
  // The sandbox server takes only a sandbox API key (pdl_sdbx_), no OAuth.
  {
    id: "paddle",
    url: "https://sandbox-mcp.paddle.com/mcp",
    env: ["PADDLE_SANDBOX_API_KEY"],
  },
  { id: "cloudflare", url: "https://mcp.cloudflare.com/mcp", env: ["CLOUDFLARE_API_TOKEN"] },
  { id: "huggingface", url: "https://huggingface.co/mcp", env: ["HF_TOKEN"], optional: true },
  {
    id: "exa",
    url: "https://mcp.exa.ai/mcp",
    env: ["EXA_API_KEY"],
    optional: true,
    header: "x-api-key",
    prefix: "",
  },
];

/**
 * Servers that need a browser sign-in once; `id` is the token file name.
 * `client` names the eval.env entries of a pre-registered OAuth app.
 */
export const OAUTH_SERVERS = [
  { id: "notion", url: "https://mcp.notion.com/mcp" },
  {
    id: "slack",
    url: "https://mcp.slack.com/mcp",
    client: ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET"],
    scope: "search:read.public channels:history channels:read users:read",
  },
  // Used only when LINEAR_API_KEY is empty.
  { id: "linear", url: "https://mcp.linear.app/mcp" },
];

/** One Google sign-in, shared by every Google server through one token file. */
export const GOOGLE = {
  id: "google",
  servers: {
    gdocs: "https://docsmcp.googleapis.com/mcp/v1",
    gdrive: "https://drivemcp.googleapis.com/mcp/v1",
    gsheets: "https://sheetsmcp.googleapis.com/mcp/v1",
    gmail: "https://gmailmcp.googleapis.com/mcp/v1",
    gcalendar: "https://calendarmcp.googleapis.com/mcp/v1",
  },
  scopes: [
    "documents.readonly",
    "documents",
    "drive.readonly",
    "drive.file",
    "spreadsheets.readonly",
    "spreadsheets",
    "gmail.readonly",
    "gmail.compose",
    // Seeding the WorkBench mailbox (messages.insert, labels, trash) needs modify.
    "gmail.modify",
    "calendar.calendarlist.readonly",
    "calendar.events.freebusy",
    "calendar.events.readonly",
    "calendar.events",
  ].map((s) => G + s),
};

/** Every server id the script knows, for --only. */
export const ALL_IDS = [
  ...new Set([
    ...HEADER_SERVERS.map((s) => s.id),
    ...OAUTH_SERVERS.map((s) => s.id),
    GOOGLE.id,
  ]),
];

export const ENV_TEMPLATE = `# MCPJam eval credentials. Private: never commit or share this file.
# Values come from the team credentials doc (ask Wanen Gao for access).
# Leave a value empty to skip that server. See docs/local-secrets.md.

# Issues
GITHUB_PAT=
JIRA_EMAIL=
JIRA_API_TOKEN=
# Empty: browser sign-in instead
LINEAR_API_KEY=

# Docs, Drive, Sheets, Gmail, Calendar (one Google sign-in covers all of them)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# Databases
NEON_API_KEY=
SUPABASE_ACCESS_TOKEN=

# Finance (sandboxes)
STRIPE_AGENT_KEY=
PADDLE_SANDBOX_API_KEY=

# Communication (the team Slack app; one browser sign-in)
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=

# Cloud
CLOUDFLARE_API_TOKEN=

# Optional: these work without a key, at lower rate limits
HF_TOKEN=
EXA_API_KEY=

# Seeding only (examples/evals/g2o-bench/scripts/seed_env.py); eval:setup ignores these.
# Direct connection strings of writable eval projects
NEON_DATABASE_URL=
SUPABASE_DATABASE_URL=
# Write-capable keys, where the eval key above is read-only
STRIPE_SEED_KEY=
PADDLE_SEED_API_KEY=
CLOUDFLARE_SEED_API_TOKEN=
CLOUDFLARE_ACCOUNT_ID=
`;

export function envFilePath(env = process.env) {
  return env.MCPJAM_EVAL_ENV || join(homedir(), ".mcpjam", "eval.env");
}

/** Parses KEY=VALUE lines; ignores blanks and comments; strips matching quotes. */
export function parseEnvFile(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, "");
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && /^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    if (value) values[key] = value;
  }
  return values;
}

const has = (creds, keys) => keys.every((k) => creds[k]);

/** Decides which steps to run from the credentials present. */
export function planSteps(creds, { only } = {}) {
  const wanted = (id) => !only || only.includes(id);
  const headers = [];
  const oauth = [];
  const skipped = [];
  let google = false;

  for (const server of HEADER_SERVERS) {
    if (!wanted(server.id)) continue;
    if (has(creds, server.env)) headers.push(server.id);
    else if (server.id === "linear") continue; // falls back to OAuth below
    else if (!server.optional) skipped.push(`${server.id} (${server.env.join(", ")} empty)`);
  }
  for (const server of OAUTH_SERVERS) {
    if (!wanted(server.id)) continue;
    if (server.id === "linear" && creds.LINEAR_API_KEY) continue;
    if (server.client && !has(creds, server.client)) {
      skipped.push(`${server.id} (${server.client.join(", ")} empty)`);
      continue;
    }
    oauth.push(server.id);
  }
  if (wanted(GOOGLE.id)) {
    if (has(creds, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"])) google = true;
    else skipped.push("google (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET empty)");
  }
  return { headers, oauth, google, skipped };
}

const isOk = (results) => results.length > 0 && results.every((r) => r.verdict === "ok");

export async function setup(options = {}, deps = {}) {
  const log = deps.log ?? console.log;
  const quiet = () => {};
  const ops = {
    check,
    login,
    refresh,
    removeEntry,
    setHeader,
    upsertEntry,
    exists: existsSync,
    ...deps.ops,
  };
  const creds = deps.creds;
  const plan = planSteps(creds, options);
  // local-oauth reads secrets from env vars by name; keep them in-process only.
  const env = { ...process.env, ...creds };
  const opDeps = { env, log: quiet };
  const secretsPath = resolveSecretsPath(undefined, env);
  const allOk = async (urls) => {
    for (const url of urls) if (!isOk(await ops.check({ url }, opDeps))) return false;
    return true;
  };

  // 1. Keys and tokens as headers.
  for (const id of plan.headers) {
    const server = HEADER_SERVERS.find((s) => s.id === id);
    const { url } = server;
    if (server.replace) ops.removeEntry({ url }, opDeps);
    const varName = server.value ? `EVAL_${id.toUpperCase()}_VALUE` : server.env[0];
    if (server.value) env[varName] = server.value(creds);
    ops.setHeader(
      {
        url,
        header: server.header ?? "Authorization",
        prefix: server.prefix ?? "Bearer ",
        valueEnv: varName,
      },
      opDeps,
    );
    log(`✓ ${id}: key saved`);
    for (const [header, value] of Object.entries(server.extra ?? {})) {
      ops.setHeader({ url, header, value }, opDeps);
    }
  }

  // 2. Google: one sign-in, one token file linked to every Google server.
  if (plan.google) {
    const urls = Object.values(GOOGLE.servers);
    const tokenFile = join("tokens", `${GOOGLE.id}.json`);
    const link = () => {
      for (const url of urls) ops.upsertEntry(secretsPath, url, { tokenFile });
    };
    const haveToken = ops.exists(resolve(dirname(secretsPath), tokenFile));
    // Google can accept initialize even when a subsequent Sheets tool call fails.
    // Reuse the shared refresh policy once for all five Google services.
    let ready = false;
    if (haveToken) {
      link();
      const [token] = await ops.refresh({ name: GOOGLE.id }, opDeps);
      if (token?.status === "fresh" && (await allOk(urls))) {
        ready = true;
        log("✓ google: token valid (Docs, Drive, Sheets, Gmail, Calendar)");
      } else {
        const [updated] =
          token?.status === "fresh"
            ? await ops.refresh({ name: GOOGLE.id, force: true }, opDeps)
            : [token];
        ready = updated?.status === "refreshed" && (await allOk(urls));
        if (ready) log("✓ google: token refreshed");
      }
    }
    if (!ready) {
      if (options.login === false) log("✗ google: needs a browser sign-in (rerun without --no-login)");
      else {
        log("→ google: opening the browser for one sign-in (Docs, Drive, Sheets, Gmail, Calendar) ...");
        await ops.login(
          {
            url: GOOGLE.servers.gdocs,
            name: GOOGLE.id,
            clientId: creds.GOOGLE_CLIENT_ID,
            clientSecretEnv: "GOOGLE_CLIENT_SECRET",
            scope: GOOGLE.scopes.join(" "),
            authParams: [
              ["access_type", "offline"],
              ["prompt", "consent"],
            ],
            resource: false,
          },
          { env, log },
        );
        link();
      }
    }
  }

  // 3. Servers with a dynamically registered OAuth client: one sign-in each.
  for (const id of plan.oauth) {
    const server = OAUTH_SERVERS.find((s) => s.id === id);
    const { url } = server;
    if (await allOk([url])) {
      log(`✓ ${id}: token valid`);
      continue;
    }
    await ops.refresh({ name: id, force: true }, opDeps);
    if (await allOk([url])) {
      log(`✓ ${id}: token refreshed`);
      continue;
    }
    if (options.login === false) {
      log(`✗ ${id}: needs a browser sign-in (rerun without --no-login)`);
      continue;
    }
    log(`→ ${id}: opening the browser for a one-time sign-in ...`);
    const client = server.client
      ? { clientId: creds[server.client[0]], clientSecretEnv: server.client[1] }
      : {};
    await ops.login(
      { url, name: id, ...client, ...(server.scope ? { scope: server.scope } : {}) },
      { env, log },
    );
  }

  for (const item of plan.skipped) log(`- skipped ${item}`);

  log("\nFinal check:");
  const results = await ops.check({}, { env, log });
  return { plan, ok: results.every((r) => r.verdict === "ok") };
}

function readCreds(path) {
  if (!existsSync(path)) {
    throw new Error(`No credentials file at ${path}. Run: npm run eval:setup -- --init`);
  }
  if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) {
    console.warn(`Warning: ${path} is readable by other users; run: chmod 600 ${path}`);
  }
  return parseEnvFile(readFileSync(path, "utf8"));
}

function init(path) {
  if (existsSync(path)) {
    console.log(`${path} already exists; edit it to add credentials.`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, ENV_TEMPLATE, { mode: 0o600 });
  chmodSync(path, 0o600);
  console.log(`Created ${path}. Fill in the values, then run: npm run eval:setup`);
}

export function parseCli(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--init") options.init = true;
    else if (arg === "--no-login") options.login = false;
    else if (arg === "--only" && i + 1 < argv.length) {
      options.only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
      const unknown = options.only.filter((id) => !ALL_IDS.includes(id));
      if (unknown.length) {
        throw new Error(`Unknown server id: ${unknown.join(", ")} (known: ${ALL_IDS.join(", ")})`);
      }
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

async function main(argv) {
  const options = parseCli(argv);
  const path = envFilePath();
  if (options.init) return init(path);
  const { ok } = await setup(options, { creds: readCreds(path) });
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}
