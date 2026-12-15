import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GOOGLE,
  HEADER_SERVERS,
  OAUTH_SERVERS,
  parseCli,
  parseEnvFile,
  planSteps,
  setup,
} from "../eval-setup.mjs";
import { normalizeServerUrl, readSecrets } from "../local-oauth.mjs";

const FULL = {
  GITHUB_PAT: "gh-test",
  JIRA_EMAIL: "qa@example.com",
  JIRA_API_TOKEN: "jira-test",
  LINEAR_API_KEY: "lin-test",
  GOOGLE_CLIENT_ID: "cid",
  GOOGLE_CLIENT_SECRET: "gsecret-test",
  NEON_API_KEY: "neon-test",
  SUPABASE_ACCESS_TOKEN: "sbp-test",
  STRIPE_AGENT_KEY: "rk-test",
  PADDLE_SANDBOX_API_KEY: "pdl_sdbx_test",
  SLACK_CLIENT_ID: "123.456",
  SLACK_CLIENT_SECRET: "slack-secret-test",
  CLOUDFLARE_API_TOKEN: "cf-test",
  EXA_API_KEY: "exa-test",
};

const SECRET_VALUES = Object.entries(FULL)
  .filter(([k]) => !/_ID$|EMAIL/.test(k))
  .map(([, v]) => v);

function tempSecrets() {
  const dir = mkdtempSync(join(tmpdir(), "eval-setup-"));
  return join(dir, "local-secrets.json");
}

async function runSetup(creds, options, ops) {
  const secretsFile = tempSecrets();
  process.env.MCPJAM_LOCAL_SECRETS_FILE = secretsFile;
  const logs = [];
  try {
    await setup(options, { creds, log: (line) => logs.push(line), ops });
  } finally {
    delete process.env.MCPJAM_LOCAL_SECRETS_FILE;
  }
  return { secretsFile, output: logs.join("\n") };
}

test("parseEnvFile skips comments and blanks and strips quotes", () => {
  assert.deepEqual(
    parseEnvFile("# c\n\nA=1\nexport B=\"two\"\nC='3'\nEMPTY=\nbad line\n"),
    { A: "1", B: "two", C: "3" },
  );
});

test("parseCli validates --only ids", () => {
  assert.deepEqual(parseCli(["--only", "neon,google"]).only, ["neon", "google"]);
  assert.throws(() => parseCli(["--only", "asana"]), /Unknown server id: asana/);
});

test("planSteps prefers keys, falls back to sign-ins, and skips what is missing", () => {
  const full = planSteps(FULL);
  assert.ok(full.headers.includes("linear"));
  assert.ok(!full.oauth.includes("linear"));
  assert.deepEqual(full.oauth, ["notion", "slack"]);
  assert.equal(full.google, true);
  assert.deepEqual(full.skipped, []);

  const empty = planSteps({});
  assert.deepEqual(empty.headers, []);
  assert.deepEqual(empty.oauth, ["notion", "linear"]);
  assert.ok(empty.skipped.some((s) => s.startsWith("slack")));
  assert.equal(empty.google, false);
  assert.ok(empty.skipped.some((s) => s.startsWith("neon")));
  assert.ok(!empty.skipped.some((s) => s.startsWith("huggingface"))); // optional

  assert.deepEqual(planSteps(FULL, { only: ["neon"] }), {
    headers: ["neon"],
    oauth: [],
    google: false,
    skipped: [],
  });
});

test("every server the script sets up is in eval-servers.json", () => {
  const list = JSON.parse(readFileSync(new URL("../../eval-servers.json", import.meta.url), "utf8"));
  const listed = new Set(
    Object.values(list.mcpServers)
      .map((s) => s.url && normalizeServerUrl(s.url))
      .filter(Boolean),
  );
  const urls = [
    ...HEADER_SERVERS.map((s) => s.url),
    ...OAUTH_SERVERS.map((s) => s.url),
    ...Object.values(GOOGLE.servers),
  ];
  for (const url of urls) assert.ok(listed.has(normalizeServerUrl(url)), `${url} missing`);
});

test("setup writes headers and shares one Google sign-in", async () => {
  const calls = [];
  const { secretsFile, output } = await runSetup(FULL, {}, {
    check: async (options) => (options.url ? [] : [{ verdict: "ok" }]),
    refresh: async (options) => calls.push(["refresh", options.name]),
    login: async (options) =>
      calls.push(["login", options.name, options.scope ?? "", options.clientId ?? ""]),
    exists: () => false,
  });

  const byUrl = Object.fromEntries(
    readSecrets(secretsFile).servers.map((s) => [normalizeServerUrl(s.url), s]),
  );
  const headersOf = (url) => byUrl[normalizeServerUrl(url)].headers;
  assert.equal(headersOf("https://api.githubcopilot.com/mcp/").Authorization, "Bearer gh-test");
  assert.equal(headersOf("https://api.githubcopilot.com/mcp/")["X-MCP-Readonly"], "true");
  assert.equal(
    headersOf("https://mcp.atlassian.com/v2/mcp?tools=all").Authorization,
    `Basic ${Buffer.from("qa@example.com:jira-test").toString("base64")}`,
  );
  assert.equal(headersOf("https://mcp.neon.tech/mcp?readonly=true").Authorization, "Bearer neon-test");
  assert.equal(headersOf("https://mcp.exa.ai/mcp")["x-api-key"], "exa-test");

  for (const url of Object.values(GOOGLE.servers)) {
    assert.equal(byUrl[normalizeServerUrl(url)].tokenFile, join("tokens", "google.json"));
  }
  const logins = calls.filter(([op]) => op === "login");
  assert.deepEqual(logins.map(([, name]) => name), ["google", "notion", "slack"]);
  assert.deepEqual(logins[2].slice(2), [
    "search:read.public channels:history channels:read users:read",
    "123.456",
  ]);
  assert.match(logins[0][2], /gmail\.readonly/);
  assert.match(logins[0][2], /spreadsheets/);
  assert.match(logins[0][2], /calendar\.events/);
  assert.equal(
    headersOf("https://sandbox-mcp.paddle.com/mcp").Authorization,
    "Bearer pdl_sdbx_test",
  );

  for (const secret of SECRET_VALUES) {
    assert.ok(!output.includes(secret), "credential leaked into logs");
  }
});

test("--no-login never opens a browser and reuses valid tokens", async () => {
  const { output } = await runSetup({ SLACK_CLIENT_ID: "1", SLACK_CLIENT_SECRET: "s" }, { login: false }, {
    check: async (options) =>
      options.url === "https://mcp.notion.com/mcp" ? [{ verdict: "ok" }] : options.url ? [] : [],
    refresh: async () => {},
    login: async () => assert.fail("login must not run with --no-login"),
  });
  assert.match(output, /notion: token valid/);
  assert.match(output, /slack: needs a browser sign-in/);
});

test("Google setup checks remaining validity even when initialize succeeds", async () => {
  for (const status of ["fresh", "refreshed", "failed"]) {
    const calls = [];
    const { output } = await runSetup(FULL, { only: ["google"], login: false }, {
      exists: () => true,
      check: async () => [{ verdict: "ok" }],
      refresh: async (options) => {
        calls.push(options);
        return [{ name: "google", status }];
      },
      login: async () => assert.fail("unexpected sign-in"),
    });
    assert.deepEqual(calls, [{ name: "google" }]);
    if (status === "failed") {
      assert.doesNotMatch(output, /google: token valid/);
      assert.match(output, /google: needs a browser sign-in/);
    } else {
      assert.match(output, status === "fresh" ? /google: token valid/ : /google: token refreshed/);
    }
  }
});

test("Google setup retries a rejected fresh token once", async () => {
  let refreshed = false;
  const { output } = await runSetup(FULL, { only: ["google"], login: false }, {
    exists: () => true,
    check: async () => [{ verdict: refreshed ? "ok" : "credentials rejected" }],
    refresh: async ({ force }) => {
      refreshed = force === true;
      return [{ name: "google", status: refreshed ? "refreshed" : "fresh" }];
    },
  });
  assert.match(output, /google: token refreshed/);
});
