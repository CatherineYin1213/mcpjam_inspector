import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { Hono } from "hono";
import { createNodeWebSocket } from "@hono/node-ws";

/**
 * End-to-end integration tests for the GitHub Copilot (`copilot --acp`)
 * backend path: real HTTP server + WebSocket gateway + AgentSessionManager +
 * SQLite store + AcpClient + in-memory Copilot-shaped ACP agent.
 */

const configState = vi.hoisted(() => ({ enabled: true }));
vi.mock("../../../config.js", async () => {
  const actual = await vi.importActual<typeof import("../../../config.js")>(
    "../../../config.js",
  );
  return {
    ...actual,
    get LOCAL_AGENT_SESSIONS_ENABLED() {
      return configState.enabled;
    },
  };
});

const consentState = vi.hoisted(() => ({ fingerprint: "b".repeat(64) }));
vi.mock("../../../utils/computers/local-consent.js", () => ({
  getLocalConsentFingerprint: async () => consentState.fingerprint,
}));

import {
  AgentServerFrameSchema,
  type AgentServerFrame,
} from "../../../../shared/agent-session-protocol.js";
import {
  createAgentSessionsWsHandler,
  resetAgentSessionsShutdownForTests,
} from "../agent-sessions-ws.js";
import { createProcessAgentConnectionFactory } from "../../../utils/agent-sessions/agent-connection.js";
import { agentCliDefinition } from "../../../utils/agent-sessions/agent-registry.js";
import type { AgentCliExit } from "../../../utils/agent-sessions/cli-supervisor.js";
import type { AgentSessionRuntime } from "../../../utils/agent-sessions/runtime.js";
import { AgentSessionManager } from "../../../utils/agent-sessions/session-manager.js";
import { AgentSessionStore } from "../../../utils/agent-sessions/store.js";
import {
  issueLocalNonce,
  resetLocalTerminalNoncesForTests,
} from "../../../utils/computers/local-terminal-auth.js";
import {
  ALLOW_DENY,
  inMemoryStdio,
  serveFakeAgent,
  type FakeAgentState,
} from "../../../utils/agent-sessions/__tests__/helpers/fake-acp-agent.js";

const ALLOWED_ORIGIN = "http://localhost:5173";
const FINGERPRINT = "b".repeat(64);
const MODE_AGENT = "https://agentclientprotocol.com/protocol/session-modes#agent";
const MODE_PLAN = "https://agentclientprotocol.com/protocol/session-modes#plan";

let dir: string;
let store: AgentSessionStore;
let runtime: AgentSessionRuntime;
let server: { port: number; close: () => Promise<void> };
let agentStates: FakeAgentState[];
const sockets: WebSocket[] = [];

function makeCopilotRuntime(): AgentSessionRuntime {
  const manager = new AgentSessionManager({
    store,
    workspaceRoot: join(dir, "workspaces"),
    connect: createProcessAgentConnectionFactory({
      launch: async () => {
        const stdio = inMemoryStdio();
        const agentState = serveFakeAgent(
          stdio.agentStream,
          async (turn) => {
            await turn.notifyCopilotEvent({ type: "assistant.turn_start" });
            await turn.update({
              sessionUpdate: "tool_call",
              toolCallId: "tc-edit",
              title: "Edit app.ts",
              kind: "edit",
              status: "in_progress",
              locations: [{ path: "/work/app.ts" }],
              rawInput: { path: "app.ts" },
            });
            const answer = await turn.requestPermission(
              "tc-edit",
              "Write app.ts",
              ALLOW_DENY,
            );
            await turn.update({
              sessionUpdate: "tool_call_update",
              toolCallId: "tc-edit",
              status: "completed",
              content: [
                {
                  type: "diff",
                  path: "/work/app.ts",
                  oldText: "const a = 1;",
                  newText: "const a = 2;",
                },
              ],
            });
            await turn.update({
              sessionUpdate: "agent_message_chunk",
              content: {
                type: "text",
                text: `Copilot handled "${turn.text}" (${answer.outcome.outcome})`,
              },
            });
            await turn.notifyCopilotEvent({
              type: "assistant.idle",
              data: { aborted: false },
            });
            return "end_turn";
          },
          {
            loadSession: true,
            configOptions: [
              {
                type: "select",
                id: "mode",
                name: "Mode",
                category: "mode",
                currentValue: MODE_AGENT,
                options: [
                  { value: MODE_AGENT, name: "Agent" },
                  { value: MODE_PLAN, name: "Plan" },
                ],
              },
              {
                type: "select",
                id: "allow_all",
                name: "Allow All",
                category: "permissions",
                currentValue: "off",
                options: [
                  { value: "on", name: "On" },
                  { value: "off", name: "Off" },
                ],
              },
            ],
          },
        );
        agentStates.push(agentState);
        let exit!: (value: AgentCliExit) => void;
        const exited = new Promise<AgentCliExit>((resolve) => {
          exit = resolve;
        });
        return {
          pid: 42,
          stdin: stdio.stdin,
          stdout: stdio.stdout,
          stderrTail: () => "",
          exited,
          stop: async () => {
            exit({ exitCode: 0, signal: null });
            return "graceful";
          },
        };
      },
      resolveCli: (id) => ({
        definition: agentCliDefinition(id),
        executable: "/opt/homebrew/bin/copilot",
      }),
      env: () => ({}),
    }),
  });
  return { manager, shutdown: () => manager.shutdown() };
}

async function startServer(): Promise<{ port: number; close: () => Promise<void> }> {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  app.get(
    "/api/web/agent-sessions",
    createAgentSessionsWsHandler(upgradeWebSocket, {
      getRuntime: async () => runtime,
    }),
  );
  const httpServer = http.createServer((req, res) => {
    res.statusCode = 404;
    res.end();
  });
  injectWebSocket(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address() as AddressInfo;
  return {
    port,
    close: () => new Promise<void>((resolve) => httpServer.close(() => resolve())),
  };
}

function connectClient(projectId: string) {
  const { nonce } = issueLocalNonce({
    kind: "agent-sessions",
    projectId,
    consentFingerprint: FINGERPRINT,
  });
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/web/agent-sessions`, [nonce], {
    headers: { Origin: ALLOWED_ORIGIN },
  });
  sockets.push(ws);
  const frames: AgentServerFrame[] = [];
  const waiters: Array<() => void> = [];
  ws.on("message", (raw) => {
    const parsed = AgentServerFrameSchema.parse(JSON.parse(raw.toString()));
    frames.push(parsed);
    for (const wake of waiters.splice(0)) wake();
  });
  let seq = 0;
  const open = new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  const send = (
    sessionId: string | null,
    channel: "chat" | "trace" | "approval" | "control",
    payload: unknown,
  ) => {
    seq += 1;
    ws.send(JSON.stringify({ sessionId, channel, seq, payload }));
  };
  const waitFor = async (
    predicate: (frame: AgentServerFrame) => boolean,
  ): Promise<AgentServerFrame> => {
    const deadline = Date.now() + 5_000;
    for (;;) {
      const found = frames.find(predicate);
      if (found) return found;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for WS frame. Saw: ${JSON.stringify(frames.map((f) => f.payload.type))}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };
  return { ws, open, send, frames, waitFor };
}

beforeEach(async () => {
  configState.enabled = true;
  consentState.fingerprint = FINGERPRINT;
  resetLocalTerminalNoncesForTests();
  resetAgentSessionsShutdownForTests();
  dir = mkdtempSync(join(tmpdir(), "copilot-ws-int-"));
  store = await AgentSessionStore.open(join(dir, "sessions.sqlite"));
  agentStates = [];
  runtime = makeCopilotRuntime();
  server = await startServer();
});

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.close();
  await runtime.shutdown();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("Copilot agent-sessions WebSocket integration", () => {
  it("runs the full Copilot lifecycle: default cwd, MCP servers, config updates, approvals, diffs, and reconnect via session/load", async () => {
    const client = connectClient("proj_copilot_e2e");
    await client.open;

    // 1. Discover agents & default workspace
    client.send(null, "control", { type: "list_agents" });
    const agentsFrame = await client.waitFor(
      (f) => f.payload.type === "agents",
    );
    expect(agentsFrame.payload.type).toBe("agents");
    if (agentsFrame.payload.type !== "agents") throw new Error("unreachable");
    const defaultCwd = agentsFrame.payload.defaultWorkingDirectory;
    expect(defaultCwd).toBeTruthy();
    expect(
      agentsFrame.payload.agents.some((agent) => agent.id === "copilot"),
    ).toBe(true);

    // 2. Create Copilot session with default workspace + forwarded MCP server
    client.send(null, "control", {
      type: "create_session",
      requestId: "req-create-1",
      cli: "copilot",
      cwd: defaultCwd!,
      mcpServers: [
        {
          type: "http",
          name: "everything",
          url: "http://127.0.0.1:3001/mcp",
          headers: [],
        },
      ],
    });
    const createdFrame = await client.waitFor(
      (f) => f.payload.type === "session_created",
    );
    if (createdFrame.payload.type !== "session_created") {
      throw new Error("unreachable");
    }
    const sessionId = createdFrame.payload.session.id;
    expect(existsSync(defaultCwd!)).toBe(true);

    // Wait for initial session_config & running state
    await client.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "session_config" &&
        f.payload.event.options.some((o) => o.id === "mode"),
    );
    await client.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "state_changed" &&
        f.payload.event.state === "running",
    );
    expect(agentStates[0].newSessions[0].mcpServers).toEqual([
      {
        type: "http",
        name: "everything",
        url: "http://127.0.0.1:3001/mcp",
        headers: [],
      },
    ]);

    // 3. Switch Copilot mode live via set_config_option
    client.send(sessionId, "control", {
      type: "set_config_option",
      configId: "mode",
      value: MODE_PLAN,
    });
    await client.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "session_config" &&
        f.payload.event.options.some(
          (o) => o.id === "mode" && o.currentValue === MODE_PLAN,
        ),
    );
    expect(agentStates[0].configChanges).toEqual([
      { configId: "mode", value: MODE_PLAN },
    ]);

    // 4. Send prompt -> handle approval -> receive diffs, Copilot activity & turn_end
    client.send(sessionId, "chat", { type: "prompt", text: "Update app.ts" });
    const permFrame = await client.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "permission_request",
    );
    if (
      permFrame.payload.type !== "event" ||
      permFrame.payload.event.type !== "permission_request"
    ) {
      throw new Error("unreachable");
    }
    client.send(sessionId, "approval", {
      type: "approval_decision",
      requestId: permFrame.payload.event.requestId,
      outcome: { outcome: "selected", optionId: "allow" },
    });

    await client.waitFor(
      (f) =>
        f.payload.type === "event" && f.payload.event.type === "turn_end",
    );

    const events = client.frames
      .filter((f) => f.payload.type === "event")
      .map((f) => (f.payload.type === "event" ? f.payload.event : null))
      .filter((e): e is NonNullable<typeof e> => e !== null);

    expect(events.some((e) => e.type === "activity" && e.kind === "turn_start")).toBe(true);
    expect(events.some((e) => e.type === "activity" && e.kind === "assistant_idle")).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "tool_call_update" &&
          e.diffs?.[0]?.path === "/work/app.ts" &&
          e.diffs[0].newText === "const a = 2;",
      ),
    ).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === "agent_message_chunk" &&
          e.text.includes('Copilot handled "Update app.ts" (selected)'),
      ),
    ).toBe(true);

    // 5. Stop session, then reconnect from a second socket using resume(connect: true)
    client.send(sessionId, "control", { type: "stop" });
    await client.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "state_changed" &&
        f.payload.event.state === "stopped",
    );

    const client2 = connectClient("proj_copilot_e2e");
    await client2.open;
    client2.send(sessionId, "control", {
      type: "resume",
      afterSeq: 0,
      connect: true,
    });
    await client2.waitFor((f) => f.payload.type === "replay_complete");
    await client2.waitFor(
      (f) =>
        f.payload.type === "event" &&
        f.payload.event.type === "state_changed" &&
        f.payload.event.state === "running" &&
        f.seq > events.at(-1)!.seq,
    );
    expect(agentStates).toHaveLength(2);
    expect(agentStates[1].loadSessions).toEqual([
      {
        sessionId: "agent-session-1",
        cwd: defaultCwd!,
        mcpServers: [],
      },
    ]);
  });
});
