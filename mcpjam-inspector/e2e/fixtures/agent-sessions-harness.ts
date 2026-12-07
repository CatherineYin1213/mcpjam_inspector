/**
 * A local server for the Claude Code agent-sessions end-to-end test.
 *
 * It serves the real Agents panel (`AgentSessionsPanel`, bundled with
 * esbuild and styled with the app's Tailwind entry) and mounts the real
 * agent-sessions WebSocket gateway over the real runtime: session manager,
 * SQLite store, CLI supervisor and ACP client, starting the real
 * `claude-agent-acp` from PATH with the user's own Claude Code login.
 *
 * Only the sign-in gate is replaced. The production nonce route also
 * requires a verified WorkOS member, which a local test cannot be; this
 * server's route keeps every other gate: the consent capability is granted,
 * verified and fingerprinted by the real device-consent module, and the
 * nonce is issued by the real single-use issuer the gateway redeems.
 *
 * Consent lives under an isolated HOME so the test never touches the user's
 * `~/.mcpjam`; the agent CLI still gets the real HOME, where its login is.
 *
 * Usage: tsx e2e/fixtures/agent-sessions-harness.ts <port> <scratchDir>
 * Prints `READY <port>` once listening.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] ?? 6390);
const scratch = process.argv[3];
if (!scratch) throw new Error("usage: agent-sessions-harness.ts <port> <scratchDir>");

const realHome = homedir();
const isolatedHome = path.join(scratch, "home");
mkdirSync(isolatedHome, { recursive: true });
// Read at import time by server/config.ts, and on every call by homedir().
process.env.HOME = isolatedHome;
process.env.MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED = "true";
process.env.MCPJAM_LOCAL_COMPUTER_ENABLED = "true";
process.env.ALLOWED_ORIGINS = `http://localhost:${port}`;

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));

const [
  { Hono },
  { serve },
  { createNodeWebSocket },
  { build },
  postcss,
  tailwind,
  { createAgentSessionsWsHandler },
  { createProcessAgentConnectionFactory },
  { buildAgentCliEnv, resolveAgentCli },
  { AgentCliSupervisor },
  { AgentSessionManager },
  { AgentSessionStore },
  consent,
  { issueLocalNonce },
] = await Promise.all([
  import("hono"),
  import("@hono/node-server"),
  import("@hono/node-ws"),
  import("esbuild"),
  import("postcss").then((m) => m.default),
  import("@tailwindcss/postcss").then((m) => m.default),
  import("../../server/routes/web/agent-sessions-ws.js"),
  import("../../server/utils/agent-sessions/agent-connection.js"),
  import("../../server/utils/agent-sessions/agent-registry.js"),
  import("../../server/utils/agent-sessions/cli-supervisor.js"),
  import("../../server/utils/agent-sessions/session-manager.js"),
  import("../../server/utils/agent-sessions/store.js"),
  import("../../server/utils/computers/local-consent.js"),
  import("../../server/utils/computers/local-terminal-auth.js"),
]);

const { token: consentToken } = await consent.grantLocalComputerConsent();

const store = await AgentSessionStore.open(path.join(scratch, "sessions.sqlite"));
const supervisor = new AgentCliSupervisor();
const manager = new AgentSessionManager({
  store,
  connect: createProcessAgentConnectionFactory({
    launch: (request) => supervisor.launch(request),
    resolveCli: (id) => resolveAgentCli(id),
    // The agent runs as the user, with the user's real home and login.
    env: () => buildAgentCliEnv({ ...process.env, HOME: realHome }),
  }),
});
const runtime = {
  manager,
  shutdown: async () => {
    await manager.shutdown();
    await supervisor.stopAll();
    store.close();
  },
};

async function bundleClient(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { AgentSessionsPanel } from "./client/src/components/agent-sessions/AgentSessionsPanel";
        const config = window.__AGENT_E2E__;
        createRoot(document.getElementById("root")).render(
          <div className="flex h-screen flex-col bg-background text-foreground">
            <AgentSessionsPanel projectId={config.projectId} consentGranted consentToken={config.consentToken} />
          </div>
        );`,
      loader: "tsx",
      resolveDir: packageRoot,
    },
    alias: {
      "@/shared": path.resolve(packageRoot, "shared"),
      "@": path.resolve(packageRoot, "client/src"),
    },
    bundle: true,
    write: false,
    format: "esm",
    jsx: "automatic",
    loader: { ".css": "empty", ".svg": "dataurl", ".png": "dataurl" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env": JSON.stringify({ MODE: "production", PROD: true, DEV: false }),
    },
    logLevel: "error",
  });
  return result.outputFiles[0].text;
}

async function buildCss(): Promise<string> {
  const entry = path.join(packageRoot, "client/src/index.css");
  const result = await postcss([tailwind({ base: packageRoot })]).process(
    readFileSync(entry, "utf8"),
    { from: entry },
  );
  return result.css;
}

const [script, css] = await Promise.all([bundleClient(), buildCss()]);

const app = new Hono();
const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app });

app.get("/", (c) =>
  c.html(`<!doctype html><html><head><meta charset="utf-8">
<title>Agent sessions e2e</title><link rel="stylesheet" href="/app.css"></head>
<body><div id="root"></div>
<script>window.__AGENT_E2E__=${JSON.stringify({ projectId: "e2e-project", consentToken })}</script>
<script type="module" src="/app.js"></script></body></html>`),
);
app.get("/app.js", (c) => c.body(script, 200, { "Content-Type": "text/javascript" }));
app.get("/app.css", (c) => c.body(css, 200, { "Content-Type": "text/css" }));

// The production route's gates, minus the WorkOS member check (see above).
app.post("/api/mcp/agent-sessions/token", async (c) => {
  const fingerprint = await consent.verifyAndFingerprintLocalConsent(
    c.req.header(consent.LOCAL_CONSENT_HEADER),
  );
  if (!fingerprint) {
    return c.json({ error: "Local computer consent is required" }, 403);
  }
  const { projectId } = await c.req.json<{ projectId: string }>();
  return c.json(
    issueLocalNonce({ kind: "agent-sessions", projectId, consentFingerprint: fingerprint }),
  );
});

app.get(
  "/api/web/agent-sessions",
  createAgentSessionsWsHandler(upgradeWebSocket, { getRuntime: async () => runtime }),
);

const server = serve({ fetch: app.fetch, port, hostname: "localhost" }, () => {
  process.stdout.write(`READY ${port}\n`);
});
injectWebSocket(server);

const stop = async () => {
  await runtime.shutdown();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
