#!/usr/bin/env node
/**
 * Standalone local GitHub Copilot (copilot --acp) Playground dev launcher.
 *
 * Mounts the real Playground ClientSelector, ComparePaneSelect,
 * LocalAgentToolsPane, LocalAgentPane, TraceViewModeTabs (Chat / Trace / Raw),
 * WebSocket gateway, SQLite store, and real `copilot --acp` binary without
 * requiring WorkOS/Convex sign-in.
 *
 * Usage (from mcpjam-inspector/):
 *   npx tsx --tsconfig server/tsconfig.json scripts/dev-local-copilot.mts
 */
import http from "node:http";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Hono } from "hono";
import { getRequestListener } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { createServer as createViteServer } from "vite";

const PORT = Number(process.env.LOCAL_COPILOT_PORT ?? 5179);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ALT_ORIGIN = `http://localhost:${PORT}`;

process.env.MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED = "true";
process.env.ALLOWED_ORIGINS = [
  process.env.ALLOWED_ORIGINS,
  ORIGIN,
  ALT_ORIGIN,
]
  .filter(Boolean)
  .join(",");

async function main() {
  const { createAgentSessionRuntime } = await import(
    "../server/utils/agent-sessions/runtime.js"
  );
  const { createAgentSessionsWsHandler } = await import(
    "../server/routes/web/agent-sessions-ws.js"
  );
  const { issueLocalNonce } = await import(
    "../server/utils/computers/local-terminal-auth.js"
  );
  const {
    getLocalConsentFingerprint,
    grantLocalComputerConsent,
  } = await import("../server/utils/computers/local-consent.js");

  const dbPath = process.env.LOCAL_COPILOT_DB_PATH?.trim()
    ? resolve(process.env.LOCAL_COPILOT_DB_PATH.trim())
    : join(homedir(), ".mcpjam", "local-copilot-playground", "sessions.sqlite");
  mkdirSync(resolve(dbPath, ".."), { recursive: true });
  const runtime = await createAgentSessionRuntime(dbPath);

  let consentFingerprint = await getLocalConsentFingerprint();
  if (!consentFingerprint) {
    await grantLocalComputerConsent();
    consentFingerprint = await getLocalConsentFingerprint();
  }
  if (!consentFingerprint) {
    throw new Error("Could not initialize local computer consent fingerprint.");
  }

  const app = new Hono();
  const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app });

  app.get("/api/web/computers/config", (c) =>
    c.json({
      localConfigured: false,
      remoteDataPlaneUrl: null,
      engines: {
        local: {
          available: true,
          terminalAvailable: true,
          browserAvailable: true,
          agentSessionsAvailable: true,
          workspaceDisplayRoot: "~/.mcpjam/computer",
        },
        cloud: { available: false },
      },
      defaultEngine: "local",
    }),
  );

  app.post("/api/mcp/agent-sessions/token", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectId?: string;
    };
    const projectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? body.projectId.trim()
        : "copilot-playground";
    return c.json(
      issueLocalNonce({
        kind: "agent-sessions",
        projectId,
        consentFingerprint,
      }),
    );
  });

  app.get(
    "/api/web/agent-sessions",
    createAgentSessionsWsHandler(upgradeWebSocket, {
      getRuntime: async () => runtime,
    }),
  );

  const backendServer = http.createServer(getRequestListener(app.fetch));
  injectWebSocket(backendServer);
  await new Promise<void>((done) =>
    backendServer.listen(0, "127.0.0.1", done),
  );
  const backendAddress = backendServer.address();
  if (!backendAddress || typeof backendAddress === "string") {
    throw new Error("Expected TCP backend address");
  }
  const backendTarget = `http://127.0.0.1:${backendAddress.port}`;

  const vite = await createViteServer({
    configFile: resolve("e2e/local-copilot.vite.config.ts"),
    server: {
      host: "127.0.0.1",
      port: PORT,
      strictPort: true,
      proxy: {
        "/api/web/agent-sessions": {
          target: backendTarget,
          ws: true,
        },
        "/api": {
          target: backendTarget,
        },
      },
    },
  });

  await vite.listen();
  process.stdout.write(
    `\nLocal GitHub Copilot Playground ready:\n  UI:      ${ORIGIN}/?project=copilot-playground\n  Backend: ${backendTarget}\n  SQLite:  ${dbPath}\n\n`,
  );

  const shutdown = async () => {
    await vite.close();
    await new Promise<void>((done) => backendServer.close(() => done()));
    await runtime.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
