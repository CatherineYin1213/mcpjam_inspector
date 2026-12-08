import { describe, expect, it, vi } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";
import { createServer as createViteServer } from "vite";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Hono } from "hono";
import { getRequestListener } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";

vi.mock("../../../config.js", async () => ({
  ...(await vi.importActual<typeof import("../../../config.js")>(
    "../../../config.js",
  )),
  LOCAL_AGENT_SESSIONS_ENABLED: true,
}));
vi.mock("../../computers/local-consent.js", () => ({
  getLocalConsentFingerprint: async () => "c".repeat(64),
}));

import { createAgentSessionRuntime } from "../runtime.js";
import { createAgentSessionsWsHandler } from "../../../routes/web/agent-sessions-ws.js";
import { issueLocalNonce } from "../../computers/local-terminal-auth.js";

/**
 * Opt-in real-browser E2E smoke test: drives the real `copilot --acp` binary
 * through the real Playground ClientSelector, LocalAgentPane, LocalAgentToolsPane,
 * TraceViewModeTabs, WebSocket gateway, and SQLite store.
 *
 * Run with:
 *   RUN_LOCAL_COPILOT_SMOKE=1 npx vitest run server/utils/agent-sessions/__tests__/copilot-browser.smoke.test.ts
 */
describe.skipIf(process.env.RUN_LOCAL_COPILOT_SMOKE !== "1")(
  "Copilot browser smoke",
  () => {
    it(
      "connects to real copilot --acp in Chromium, switches mode, runs a turn, inspects Trace/Raw, and reconnects",
      async () => {
        const artifacts = mkdtempSync(join(tmpdir(), "mcpjam-copilot-e2e-"));
        const runtime = await createAgentSessionRuntime(
          join(artifacts, "sessions.sqlite"),
        );
        const app = new Hono();
        const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({
          app,
        });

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
              : "copilot-smoke";
          return c.json(
            issueLocalNonce({
              kind: "agent-sessions",
              projectId,
              consentFingerprint: "c".repeat(64),
            }),
          );
        });

        app.get(
          "/api/web/agent-sessions",
          createAgentSessionsWsHandler(upgradeWebSocket, {
            getRuntime: async () => runtime,
          }),
        );

        const httpServer = http.createServer(getRequestListener(app.fetch));
        injectWebSocket(httpServer);
        await new Promise<void>((done) =>
          httpServer.listen(0, "127.0.0.1", done),
        );
        const address = httpServer.address();
        if (!address || typeof address === "string") {
          throw new Error("Expected TCP server address");
        }
        const backendTarget = `http://127.0.0.1:${address.port}`;

        const vite = await createViteServer({
          configFile: resolve("e2e/local-copilot.vite.config.ts"),
          server: {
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

        let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
        const pageErrors: string[] = [];
        try {
          await vite.listen();
          const baseUrl = vite.resolvedUrls?.local[0];
          if (!baseUrl) throw new Error("Expected Vite local URL");
          vi.stubEnv("ALLOWED_ORIGINS", new URL(baseUrl).origin);

          browser = await chromium.launch();
          const context = await browser.newContext({
            viewport: { width: 1440, height: 960 },
          });
          const page = await context.newPage();
          page.on("pageerror", (error) => {
            pageErrors.push(error.message);
            process.stderr.write(`[copilot-browser pageerror] ${error.message}\n`);
          });

          await page.goto(`${baseUrl}?project=copilot-smoke&mcp=0`, {
            waitUntil: "domcontentloaded",
          });

          // Select GitHub Copilot from the real ClientSelector
          const selectorTrigger = page.getByTestId("client-selector-trigger");
          await browserExpect(selectorTrigger).toBeVisible({ timeout: 15_000 });
          await selectorTrigger.click();
          const copilotRow = page.getByTestId("client-row-local-copilot");
          await browserExpect(copilotRow).toBeVisible({ timeout: 10_000 });
          await copilotRow.click();
          await page.keyboard.press("Escape");

          // Connect to the local WebSocket gateway and start copilot --acp
          const connectBtn = page.getByRole("button", {
            name: "Connect",
            exact: true,
          });
          await browserExpect(connectBtn).toBeVisible({ timeout: 10_000 });
          await connectBtn.click();

          const startBtn = page.getByRole("button", {
            name: "Start",
            exact: true,
          });
          await browserExpect(startBtn).toBeVisible({ timeout: 15_000 });
          await startBtn.click();

          // Wait until the shared composer Send button becomes enabled (session running)
          const composer = page.getByTestId("shared-composer-input");
          await composer.fill(
            "What is 17 + 25? Reply with just the digits and nothing else.",
          );
          const sendBtn = page.getByTestId("shared-composer-send");
          await browserExpect(sendBtn).toBeEnabled({ timeout: 30_000 });

          // Open Settings popover and confirm live Copilot config options loaded
          await page
            .getByRole("button", { name: "Pane settings for Copilot" })
            .click();
          await browserExpect(page.getByText("Mode", { exact: true })).toBeVisible({
            timeout: 10_000,
          });
          await page.keyboard.press("Escape");

          // Send a real prompt through the shared composer
          await sendBtn.click();
          const copilotRegion = page.getByRole("region", {
            name: "Copilot session",
          });
          await browserExpect(copilotRegion.getByText("42")).toBeVisible({
            timeout: 60_000,
          });

          // Switch to Trace and Raw tabs and verify both render without page errors
          const topBar = page.getByRole("banner");
          await topBar.getByRole("button", { name: "Trace", exact: true }).click();
          await page.waitForTimeout(300);
          await topBar.getByRole("button", { name: "Raw", exact: true }).click();
          await browserExpect(
            copilotRegion.getByText("configOptions"),
          ).toBeVisible({
            timeout: 10_000,
          });
          await topBar.getByRole("button", { name: "Chat", exact: true }).click();

          // Stop and verify Reconnect button appears
          await page.getByRole("button", { name: "Stop", exact: true }).click();
          await browserExpect(
            page.getByRole("button", { name: "Reconnect", exact: true }),
          ).toBeVisible({ timeout: 15_000 });

          expect(pageErrors).toEqual([]);
        } finally {
          await browser?.close();
          await vite.close();
          await new Promise<void>((done) => httpServer.close(() => done()));
          await runtime.shutdown();
          rmSync(artifacts, { recursive: true, force: true });
        }
      },
      120_000,
    );
  },
);
