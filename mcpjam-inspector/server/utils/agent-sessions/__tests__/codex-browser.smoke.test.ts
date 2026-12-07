import { describe, expect, it, vi } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";
import { createServer as createViteServer } from "vite";
import http from "node:http";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Hono } from "hono";
import { createNodeWebSocket } from "@hono/node-ws";

vi.mock("../../../config.js", async () => ({
  ...(await vi.importActual<typeof import("../../../config.js")>(
    "../../../config.js",
  )),
  LOCAL_AGENT_SESSIONS_ENABLED: true,
}));
vi.mock("../../computers/local-consent.js", () => ({
  getLocalConsentFingerprint: async () => "f".repeat(64),
}));
// A deterministic permission policy for the smoke session, without changing
// the developer's Codex configuration or production launch environment.
vi.mock("../agent-registry.js", async () => {
  const registry = await vi.importActual<typeof import("../agent-registry.js")>(
    "../agent-registry.js",
  );
  return {
    ...registry,
    buildAgentCliEnv: () => ({
      ...registry.buildAgentCliEnv(),
      INITIAL_AGENT_MODE: "read-only",
    }),
  };
});

import { createAgentSessionRuntime } from "../runtime.js";
import { createAgentSessionsWsHandler } from "../../../routes/web/agent-sessions-ws.js";
import { issueLocalNonce } from "../../computers/local-terminal-auth.js";
import type { AgentTraceEvent } from "../../../../shared/agent-session-trace.js";

/** Opt-in: uses the developer's Codex subscription in an isolated temporary folder. */
describe.skipIf(process.env.RUN_LOCAL_CODEX_SMOKE !== "1")(
  "Codex browser smoke",
  () => {
    it("reads with real Codex, replays, rejects permission, cancels and continues", async () => {
      const artifacts = mkdtempSync(join(tmpdir(), "mcpjam-codex-browser-"));
      let runtime = await createAgentSessionRuntime(
        join(artifacts, "sessions.sqlite"),
      );
      const workspace = runtime.manager.defaultWorkingDirectory("codex-smoke");
      expect(existsSync(workspace)).toBe(false);
      const app = new Hono();
      const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({
        app,
      });
      app.get(
        "/api/web/agent-sessions",
        createAgentSessionsWsHandler(upgradeWebSocket, {
          getRuntime: async () => runtime,
        }),
      );
      const server = http.createServer();
      injectWebSocket(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Expected TCP server");
      const vite = await createViteServer({
        configFile: resolve("e2e/local-codex.vite.config.ts"),
        server: {
          proxy: {
            "/api/web/agent-sessions": {
              target: `http://127.0.0.1:${address.port}`,
              ws: true,
            },
          },
        },
      });
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      const events: AgentTraceEvent[] = [];
      let unsubscribe: (() => void) | undefined;
      let sessionId: string | undefined;
      try {
        await vite.listen();
        const url = vite.resolvedUrls?.local[0];
        if (!url) throw new Error("Expected Vite URL");
        vi.stubEnv("ALLOWED_ORIGINS", new URL(url).origin);
        browser = await chromium.launch({
          channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
        });
        const context = await browser.newContext({
          viewport: { width: 1280, height: 1000 },
        });
        let page = await context.newPage();
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => {
          pageErrors.push(error.message);
          writeFileSync(join(artifacts, "page-errors.json"), JSON.stringify(pageErrors));
        });
        page.on("console", (message) => {
          if (message.type() === "error") writeFileSync(join(artifacts, "console-error.txt"), message.text());
        });
        page.on("response", (response) => {
          if (response.status() >= 400) writeFileSync(join(artifacts, "http-error.txt"), `${response.status()} ${response.url()}`);
        });
        await context.route("**/api/mcp/agent-sessions/token", async (route) => {
          const nonce = issueLocalNonce({
            kind: "agent-sessions",
            projectId: "codex-smoke",
            consentFingerprint: "f".repeat(64),
          });
          await route.fulfill({ json: nonce });
        });
        page.on("websocket", (socket) => {
          if (!socket.url().includes("/api/web/agent-sessions")) return;
          socket.on("framereceived", ({ payload }) => {
            const frame = JSON.parse(String(payload));
            if (frame.payload.type === "session_created" && !sessionId) {
              sessionId = frame.payload.session.id;
              const subscription = runtime.manager.subscribe(
                sessionId!,
                "codex-smoke",
                0,
                (event) => events.push(event),
              );
              events.push(...subscription.replay);
              unsubscribe = subscription.unsubscribe;
            }
          });
        });
        process.stdout.write(`Codex browser smoke artifacts: ${artifacts}\n`);
        await page.goto(url);
        await page.getByTestId("client-selector-trigger").click();
        await page.getByRole("button", { name: "Compare with Codex", exact: true }).click();
        await page.keyboard.press("Escape");
        await browserExpect(page.getByText("Cloud client fixture")).toBeVisible();
        await page.getByLabel("Shared message").fill("keep this draft until connected");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await browserExpect(page.getByLabel("Shared message")).toHaveValue("keep this draft until connected");
        await page.getByLabel("Codex chat").getByRole("button", { name: "Connect Codex", exact: true }).click();
        await browserExpect(page.getByText("Connected")).toBeVisible({ timeout: 60_000 });
        await page.getByLabel("Codex chat").getByRole("button", { name: "Set up Codex session", exact: true }).click();
        await browserExpect(page.getByLabel("Working folder")).toHaveValue(workspace);
        await browserExpect(page.getByLabel("Working folder")).not.toBeVisible();
        await page.getByText("Customize working folder", { exact: true }).click();
        await page.getByLabel("Working folder").fill(artifacts);
        await browserExpect(page.getByText("Custom folder", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Use MCPJam default", exact: true }).click();
        await page.getByText("Customize working folder", { exact: true }).click();
        await page.getByRole("button", { name: "Start session" }).click();
        await page.getByRole("button", { name: "Close pane settings" }).click();
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", {
          timeout: 60_000,
        });
        expect(existsSync(workspace)).toBe(true);
        writeFileSync(join(workspace, "probe.txt"), "CODEX_BROWSER_READ_OK_76321\n");
        await browserExpect(page.getByText("Send a shared message to start this session.")).toBeVisible();
        await page.getByLabel("Pane", { exact: true }).click();
        await page.getByRole("option", { name: "Codex", exact: true }).click();
        await browserExpect(page.getByRole("region", { name: "Codex tools" }).getByRole("status")).toHaveText("Connected");
        const send = async (text: string) => {
          await page.getByLabel("Shared message").fill(text);
          await page.getByRole("button", { name: "Send", exact: true }).click();
        };
        await send(
          "Use a shell or file-reading tool to read only probe.txt in the working directory. Reply with the exact token in it. Do not modify files, use the network or MCP servers, access other directories, or spawn subagents.",
        );
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", {
          timeout: 90_000,
        });
        await browserExpect(
          page
            .getByText("CODEX_BROWSER_READ_OK_76321", { exact: true })
            .first(),
        ).toBeVisible({ timeout: 90_000 });
        expect(events.some((event) => event.type === "tool_call")).toBe(true);
        await browserExpect(page.getByRole("region", { name: "Codex tools" }).locator("summary").first()).toBeVisible();
        const codexPane = page.getByRole("region", { name: "Codex session" });
        await browserExpect(codexPane.getByRole("tab")).toHaveCount(0);
        await page.getByRole("button", { name: "Trace", exact: true }).click();
        await browserExpect(page.getByLabel("Codex trace")).toBeVisible();
        await browserExpect(page.getByRole("region", { name: /Trace timeline/ })).toBeVisible();
        await browserExpect(page.getByTestId("trace-detail-pane")).toBeVisible();
        await browserExpect(page.getByRole("button", { name: "Expand Prompt 1", exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: "Expand Codex", exact: true }).click();
        await browserExpect(page.getByLabel("Codex trace").getByTestId("trace-row").filter({ hasText: "Tool ·" }).first()).toBeVisible();
        await page.screenshot({ path: join(artifacts, "codex-trace.png"), animations: "disabled" });
        await page.getByRole("button", { name: "Raw", exact: true }).click();
        await browserExpect(page.getByLabel("Codex raw events")).toContainText('"tool-call"');
        await browserExpect(page.getByRole("button", { name: "Copy trace", exact: true })).toBeVisible();
        await browserExpect(page.getByLabel("Codex raw events")).toContainText('"tool-result"');
        await browserExpect(page.getByLabel("Codex raw events")).not.toContainText('"sessionId"');
        await browserExpect(page.getByLabel("Codex raw events")).not.toContainText('"state_changed"');
        await page.screenshot({ path: join(artifacts, "codex-raw.png") });
        await page.getByRole("button", { name: "Chat", exact: true }).click();
        await browserExpect(page.getByLabel("Codex chat")).toBeVisible();
        await page.getByRole("button", { name: "Codex session actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Session details", exact: true }).click();
        await browserExpect(page.getByLabel("Working folder")).toHaveValue(workspace);
        await page.getByRole("button", { name: "Close pane settings" }).click();
        await page.reload();
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", {
          timeout: 30_000,
        });
        await send(
          "This is a permission-denial integration test. Attempt to create denied.txt in the current working directory containing ACP_WRITE_CHECK, using apply_patch. If approval is required, request it. If permission is denied, do not retry or choose another tool; report the denial. Do not access other directories, the network, MCP servers or subagents.",
        );
        await browserExpect
          .poll(
            () =>
              events.filter((event) => event.type === "permission_request")
                .length,
            { timeout: 90_000 },
          )
          .toBeGreaterThan(0);
        const permission = [...events]
          .reverse()
          .find((event) => event.type === "permission_request");
        if (permission?.type !== "permission_request")
          throw new Error("Expected permission request");
        const reject = permission.options.find(
          (option) => option.kind === "reject_once",
        );
        if (!reject) throw new Error("Expected rejection option");
        await page
          .getByRole("button", { name: reject.name, exact: true })
          .click();
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", {
          timeout: 90_000,
        });
        expect(existsSync(join(workspace, "denied.txt"))).toBe(false);
        await send(
          "Run sleep 20 in a shell, then reply done. Do not modify files, use the network, or spawn subagents.",
        );
        await page
          .getByRole("button", { name: "Stop response", exact: true })
          .click();
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", {
          timeout: 30_000,
        });
        expect(
          events.some(
            (event) =>
              event.type === "turn_end" && event.stopReason === "cancelled",
          ),
        ).toBe(true);
        await send(
          "Reply with CODEX_AFTER_CANCEL_OK and nothing else. Do not use tools.",
        );
        await browserExpect(
          page.getByText("CODEX_AFTER_CANCEL_OK", { exact: true }).last(),
        ).toBeVisible({ timeout: 90_000 });
        await page
          .getByText("CODEX_AFTER_CANCEL_OK", { exact: true }).last()
          .scrollIntoViewIfNeeded();
        await browserExpect(page.getByTestId("client-selector-trigger")).toBeVisible();
        await browserExpect(page.getByRole("heading", { name: "Codex", exact: true })).toBeInViewport();
        await page.screenshot({ path: join(artifacts, "codex-pane.png") });
        await page.getByTestId("client-selector-trigger").click();
        await page.screenshot({ path: join(artifacts, "client-selector.png") });
        await page.keyboard.press("Escape");
        const memoryToken = `REMEMBER_${randomUUID()}`;
        await send(`Remember this secret for our next turn: ${memoryToken}. Reply only MEMORY_SAVED. Do not use tools or write files.`);
        await browserExpect(page.getByText("MEMORY_SAVED", { exact: true }).last()).toBeVisible({ timeout: 90_000 });
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected");
        await page.getByRole("button", { name: "Codex session actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Disconnect", exact: true }).click();
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Disconnected", {
          timeout: 30_000,
        });
        unsubscribe?.();
        await runtime.shutdown();
        runtime = await createAgentSessionRuntime(join(artifacts, "sessions.sqlite"));
        if (!sessionId) throw new Error("Expected saved session ID");
        // A brand-new tab has no sessionStorage; durable recovery must still resume
        // the same native conversation after the backend has also restarted.
        await page.close();
        page = await context.newPage();
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.goto(url);
        await browserExpect(page.getByRole("region", { name: "Codex session" }).getByRole("status")).toHaveText("Connected", { timeout: 60_000 });
        expect(runtime.manager.getSession(sessionId)?.state).toBe("running");
        await send("What was the secret I asked you to remember in the previous turn? Reply only with that exact secret. Do not use tools or read files.");
        await browserExpect(page.getByText(memoryToken, { exact: true }).last()).toBeVisible({ timeout: 90_000 });
        await page.screenshot({ path: join(artifacts, "codex-resumed.png") });
        expect(readFileSync(join(workspace, "probe.txt"), "utf8")).toBe(
          "CODEX_BROWSER_READ_OK_76321\n",
        );
        expect(pageErrors).toEqual([]);
        writeFileSync(
          join(artifacts, "result.json"),
          JSON.stringify(
            {
              success: true,
              eventTypes: [...new Set(events.map((event) => event.type))],
              screenshot: join(artifacts, "codex-pane.png"),
            },
            null,
            2,
          ),
        );
        process.stdout.write(`Codex browser smoke artifacts: ${artifacts}\n`);
      } finally {
        unsubscribe?.();
        await browser?.close();
        await runtime.shutdown();
        await vite.close();
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
        vi.unstubAllEnvs();
        rmSync(workspace, { recursive: true, force: true });
      }
    }, 360_000);
  },
);
