import assert from "node:assert/strict";
import test from "node:test";
import { demoEnvironment } from "../start-demo.mjs";

const app = "https://app-test.trycloudflare.com";
const sandbox = "https://sandbox-test.trycloudflare.com";
test("only the app origin can call Inspector", () => {
  const config = { mcpServers: { search: { command: "uvx" } } };
  const env = demoEnvironment(app, sandbox, config);
  assert.equal(env.MCPJAM_ALLOWED_HOSTS, new URL(app).hostname);
  assert.equal(env.ALLOWED_ORIGINS, app);
  assert.equal(env.WEB_ALLOWED_ORIGINS, app);
  assert.equal(env.MCPJAM_LOCAL_SANDBOX_ORIGIN, sandbox);
  assert.equal(env.VITE_MCPJAM_HOSTED_MODE, "false");
  assert.equal(env.MCPJAM_LOCAL_DEMO, "true");
  assert.equal(env.MCPJAM_DEMO_AGENTS, "false");
  assert.equal(demoEnvironment(app, sandbox, config, true).MCPJAM_DEMO_AGENTS, "true");
  assert.equal(env.DOCKER_CONTAINER, "false");
  assert.equal(env.LOCAL_EVALS_DIR, undefined);
  assert.deepEqual(JSON.parse(env.MCP_CONFIG_DATA), config);
});
test("pins the demo's feature flags over inherited ones", () => {
  const env = demoEnvironment(app, sandbox, {});
  assert.deepEqual(JSON.parse(env.MCPJAM_FEATURE_FLAGS), {
    "mcp-events-enabled": false,
  });
  assert.equal(env.MCPJAM_FEATURE_FLAGS_FILE, "");
});
test("rejects malformed, wildcard and shared origins", () => {
  for (const invalid of [
    "",
    null,
    "https://*.trycloudflare.com",
    "http://app.trycloudflare.com",
    app + "/x",
    app + ".example.org",
  ]) {
    assert.throws(() => demoEnvironment(invalid, sandbox, {}));
    assert.throws(() => demoEnvironment(app, invalid, {}));
  }
  assert.throws(() => demoEnvironment(app, app, {}));
});
