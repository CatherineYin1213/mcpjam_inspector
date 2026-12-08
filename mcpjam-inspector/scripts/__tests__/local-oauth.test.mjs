import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  check,
  chooseAuthMethod,
  clientCredentials,
  discover,
  login,
  normalizeServerUrl,
  parseArgs,
  parseWwwAuthenticate,
  readSecrets,
  refresh,
  setHeader,
} from "../local-oauth.mjs";

/**
 * A small MCP server + OAuth authorization server on one origin, checking
 * what a real provider checks: PKCE, redirect URI, resource, client auth.
 */
async function startProvider({ requireSecret = false, dcr = true } = {}) {
  const state = { codes: new Map(), tokenCalls: [], registered: null, issued: 0 };
  const server = createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === "/mcp") {
      return json(401, { error: "unauthorized" }, {
        "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="read write"`,
      });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      return json(200, { resource: `${base}/mcp`, authorization_servers: [`${base}/as`] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server/as") {
      return json(200, {
        issuer: `${base}/as`,
        authorization_endpoint: `${base}/as/authorize`,
        token_endpoint: `${base}/as/token`,
        ...(dcr ? { registration_endpoint: `${base}/as/register` } : {}),
        token_endpoint_auth_methods_supported: ["client_secret_basic", "none"],
      });
    }
    if (url.pathname === "/as/register") {
      const body = JSON.parse(raw);
      state.registered = body;
      return json(201, { client_id: "dcr-client", token_endpoint_auth_method: "none" });
    }
    if (url.pathname === "/as/authorize") {
      const p = url.searchParams;
      const code = `code-${state.codes.size + 1}`;
      state.codes.set(code, {
        challenge: p.get("code_challenge"),
        redirect: p.get("redirect_uri"),
        clientId: p.get("client_id"),
        resource: p.get("resource"),
        scope: p.get("scope"),
      });
      const back = new URL(p.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", p.get("state"));
      res.writeHead(302, { Location: back.href });
      return res.end();
    }
    if (url.pathname === "/as/token") {
      const p = new URLSearchParams(raw);
      const auth = req.headers.authorization;
      state.tokenCalls.push({ params: Object.fromEntries(p), auth });
      let clientId = p.get("client_id");
      if (auth?.startsWith("Basic ")) {
        const [id, secret] = Buffer.from(auth.slice(6), "base64")
          .toString()
          .split(":")
          .map(decodeURIComponent);
        if (secret !== "s3cret") return json(401, { error: "invalid_client" });
        clientId = id;
      } else if (requireSecret) {
        return json(401, { error: "invalid_client" });
      }
      state.issued += 1;
      if (p.get("grant_type") === "authorization_code") {
        const issued = state.codes.get(p.get("code"));
        const expected = createHash("sha256")
          .update(p.get("code_verifier") ?? "")
          .digest("base64url");
        if (
          !issued ||
          issued.challenge !== expected ||
          issued.redirect !== p.get("redirect_uri") ||
          issued.clientId !== clientId ||
          p.get("resource") !== `${base}/mcp`
        ) {
          return json(400, { error: "invalid_grant" });
        }
        return json(200, {
          access_token: `at-${state.issued}`,
          refresh_token: "rt-1",
          token_type: "bearer",
          expires_in: 3600,
        });
      }
      if (p.get("grant_type") === "refresh_token") {
        if (p.get("refresh_token") !== "rt-1") return json(400, { error: "invalid_grant" });
        return json(200, { access_token: `at-${state.issued}`, expires_in: 3600 });
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, state, close: () => new Promise((r) => server.close(r)) };
}

// Plays the browser: follow the authorize redirect into the local callback.
const fakeBrowser = async (authorizeUrl) => {
  const r = await fetch(authorizeUrl, { redirect: "manual" });
  await fetch(r.headers.get("location"));
};

function tempDir() {
  return mkdtempSync(join(tmpdir(), "local-oauth-"));
}

let nextPort = 34100 + Math.floor(Math.random() * 500);
const redirect = () => `http://localhost:${nextPort++}/callback`;

test("parses WWW-Authenticate parameters", () => {
  assert.deepEqual(
    parseWwwAuthenticate('Bearer realm="x", resource_metadata="https://a/b", scope="a b"'),
    { realm: "x", resource_metadata: "https://a/b", scope: "a b" },
  );
});

test("normalizes URLs like the server does", () => {
  assert.equal(normalizeServerUrl("https://A.example/mcp/"), "https://a.example/mcp");
  assert.equal(normalizeServerUrl("https://a.example/?x=1"), "https://a.example?x=1");
});

test("refuses a client secret on the command line", () => {
  assert.throws(() => parseArgs(["login", "--client-secret", "x"]), /environment variable/);
  assert.deepEqual(parseArgs(["refresh", "--loop", "30"]).options, { loop: 30 });
});

test("chooses client authentication", () => {
  assert.equal(chooseAuthMethod(undefined, ["client_secret_basic"]), "none");
  assert.equal(chooseAuthMethod("s", ["client_secret_post"]), "client_secret_post");
  assert.equal(chooseAuthMethod("s", undefined), "client_secret_basic");
});

test("discovers endpoints from the 401 challenge", async () => {
  const p = await startProvider();
  try {
    const meta = await discover(`${p.base}/mcp`);
    assert.equal(meta.tokenEndpoint, `${p.base}/as/token`);
    assert.equal(meta.resource, `${p.base}/mcp`);
    assert.equal(meta.scope, "read write");
  } finally {
    await p.close();
  }
});

test("login with dynamic registration, then refresh", async () => {
  const p = await startProvider();
  const dir = tempDir();
  const secretsFile = join(dir, "local-secrets.json");
  try {
    let t = 1_000_000;
    const { tokenPath } = await login(
      { url: `${p.base}/mcp`, name: "mock", secretsFile, redirectUri: redirect() },
      { openUrl: fakeBrowser, log: () => {}, now: () => t, env: {} },
    );
    const record = JSON.parse(readFileSync(tokenPath, "utf8"));
    assert.equal(record.access_token, "at-1");
    assert.equal(record.client_id, "dcr-client");
    assert.equal(record.expires_at, t + 3600_000);
    assert.equal(p.state.registered.token_endpoint_auth_method, "none");
    assert.equal(statSync(tokenPath).mode & 0o777, 0o600);
    assert.deepEqual(readSecrets(secretsFile).servers, [
      { url: `${p.base}/mcp`, tokenFile: join("tokens", "mock.json") },
    ]);

    // Fresh tokens are left alone; near expiry they are renewed.
    let results = await refresh({ secretsFile }, { log: () => {}, now: () => t });
    assert.deepEqual(results, [{ name: "mock", status: "fresh" }]);
    t += 3600_000 - 60_000;
    results = await refresh({ secretsFile }, { log: () => {}, now: () => t });
    assert.deepEqual(results, [{ name: "mock", status: "refreshed" }]);
    const renewed = JSON.parse(readFileSync(tokenPath, "utf8"));
    assert.equal(renewed.access_token, "at-2");
    assert.equal(renewed.refresh_token, "rt-1", "keeps the refresh token when none is returned");
  } finally {
    await p.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("login with a preregistered confidential client sends the secret", async () => {
  const p = await startProvider({ requireSecret: true, dcr: false });
  const dir = tempDir();
  const secretsFile = join(dir, "local-secrets.json");
  try {
    await login(
      {
        url: `${p.base}/mcp`,
        name: "asana-like",
        clientId: "pre client",
        clientSecretEnv: "MY_SECRET",
        secretsFile,
        redirectUri: redirect(),
      },
      { openUrl: fakeBrowser, log: () => {}, env: { MY_SECRET: "s3cret" } },
    );
    const call = p.state.tokenCalls[0];
    assert.match(call.auth, /^Basic /);
    assert.equal(call.params.client_secret, undefined);
  } finally {
    await p.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without dynamic registration, asks for a client id", async () => {
  const p = await startProvider({ dcr: false });
  const dir = tempDir();
  try {
    await assert.rejects(
      login(
        { url: `${p.base}/mcp`, secretsFile: join(dir, "s.json"), redirectUri: redirect() },
        { openUrl: fakeBrowser, log: () => {}, env: {} },
      ),
      /--client-id/,
    );
  } finally {
    await p.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("set-header reads the value from the environment", () => {
  const dir = tempDir();
  const secretsFile = join(dir, "s.json");
  try {
    setHeader(
      { url: "https://mcp.linear.app/mcp", header: "Authorization", valueEnv: "K", prefix: "Bearer ", secretsFile },
      { env: { K: "lin_api_x" }, log: () => {} },
    );
    assert.deepEqual(readSecrets(secretsFile).servers, [
      { url: "https://mcp.linear.app/mcp", headers: { Authorization: "Bearer lin_api_x" } },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parses auth params and --no-resource", () => {
  const { options } = parseArgs([
    "login", "--url", "https://x.example/mcp",
    "--auth-param", "access_type=offline", "--auth-param", "prompt=consent", "--no-resource",
  ]);
  assert.deepEqual(options.authParams, [["access_type", "offline"], ["prompt", "consent"]]);
  assert.equal(options.resource, false);
  assert.throws(() => parseArgs(["login", "--auth-param", "novalue"]), /key=value/);
});

test("login forwards auth params and can leave out resource", async () => {
  const p = await startProvider();
  const dir = tempDir();
  let seen;
  try {
    // The mock provider insists on `resource`, so leaving it out fails the
    // exchange; what matters is that neither request carried it.
    await assert.rejects(
      login(
        {
          url: `${p.base}/mcp`, name: "g", secretsFile: join(dir, "s.json"), redirectUri: redirect(),
          authParams: [["access_type", "offline"]], resource: false,
        },
        {
          openUrl: async (u) => { seen = new URL(u); await fakeBrowser(u); },
          log: () => {}, env: {},
        },
      ),
      /invalid_grant/,
    );
    assert.equal(seen.searchParams.get("access_type"), "offline");
    assert.equal(seen.searchParams.has("resource"), false);
    assert.equal(p.state.tokenCalls[0].params.resource, undefined);
  } finally {
    await p.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("client-credentials mints a token and refresh re-mints it", async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization, body: String(init.body) });
    return new Response(JSON.stringify({ access_token: `cc-${calls.length}`, expires_in: 100 }), { status: 200 });
  };
  const dir = tempDir();
  const secretsFile = join(dir, "s.json");
  try {
    let t = 0;
    const { tokenPath } = await clientCredentials(
      {
        url: "https://mcp.sandbox.paypal.com/http", tokenEndpoint: "https://api-m.sandbox.paypal.com/v1/oauth2/token",
        clientId: "id", clientSecretEnv: "S", name: "paypal", secretsFile,
      },
      { fetchFn, log: () => {}, env: { S: "sec" }, now: () => t },
    );
    assert.match(calls[0].auth, /^Basic /);
    assert.match(calls[0].body, /grant_type=client_credentials/);
    assert.equal(JSON.parse(readFileSync(tokenPath, "utf8")).access_token, "cc-1");
    t = 95_000;
    const results = await refresh({ secretsFile }, { fetchFn, log: () => {}, now: () => t });
    assert.deepEqual(results, [{ name: "paypal", status: "refreshed" }]);
    assert.equal(JSON.parse(readFileSync(tokenPath, "utf8")).access_token, "cc-2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("set-header takes a literal value only for non-credential headers", () => {
  const dir = tempDir();
  const secretsFile = join(dir, "s.json");
  try {
    setHeader({ url: "https://api.githubcopilot.com/mcp/", header: "X-MCP-Readonly", value: "true", secretsFile }, { log: () => {}, env: {} });
    assert.deepEqual(readSecrets(secretsFile).servers[0].headers, { "X-MCP-Readonly": "true" });
    assert.throws(
      () => setHeader({ url: "https://a.example/mcp", header: "Authorization", value: "x", secretsFile }, { log: () => {}, env: {} }),
      /--value-env/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("check reports status per server without printing values", async () => {
  const dir = tempDir();
  const secretsFile = join(dir, "s.json");
  const lines = [];
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push(init.headers.Authorization);
    return new Response("{}", { status: String(url).includes("good") ? 200 : 401 });
  };
  try {
    setHeader({ url: "https://good.example/mcp", header: "Authorization", valueEnv: "K", prefix: "Bearer ", secretsFile }, { env: { K: "s3cret-a" }, log: () => {} });
    setHeader({ url: "https://bad.example/mcp", header: "Authorization", valueEnv: "K", prefix: "Basic ", secretsFile }, { env: { K: "s3cret-b" }, log: () => {} });
    const results = await check({ secretsFile }, { fetchFn, log: (l) => lines.push(l) });
    assert.deepEqual(results.map((r) => [r.status, r.verdict]), [[200, "ok"], [401, "credentials rejected"]]);
    assert.deepEqual(seen, ["Bearer s3cret-a", "Basic s3cret-b"]);
    assert.doesNotMatch(lines.join("\n"), /s3cret/);
    const one = await check({ secretsFile, url: "https://bad.example/mcp/" }, { fetchFn, log: () => {} });
    assert.equal(one.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
