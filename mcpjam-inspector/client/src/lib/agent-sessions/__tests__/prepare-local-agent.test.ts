import { beforeEach, expect, it, vi } from "vitest";
import { AgentSessionSocket } from "../agent-session-socket";
import { AgentSessionsStore } from "../agent-sessions-store";
import { CODEX_AGENT } from "../local-agents";
import {
  localAgentStartError,
  prepareLocalAgent,
  waitForAgentSnapshot,
} from "../prepare-local-agent";
import { FakeAgentWebSocket, fakeWsFactory } from "./fake-agent-ws";

vi.mock("../agent-session-socket", async (original) => ({
  ...(await original<typeof import("../agent-session-socket")>()),
  mintAgentSessionNonce: async () => "n".repeat(32),
}));

beforeEach(() => {
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
});

function setup() {
  const store = new AgentSessionsStore(
    "first-send",
    (options) =>
      new AgentSessionSocket({
        ...options,
        baseUrl: "ws://inspector.test",
        wsFactory: fakeWsFactory,
      }),
  );
  const onSession = vi.fn();
  const args = {
    agent: CODEX_AGENT,
    projectId: "first-send",
    consentToken: "consent",
    store,
    sessionId: null,
    choices: { model: "test-model" },
    mcpServers: [],
    isCurrent: () => true,
    onSession,
  };
  return { store, args, onSession };
}

async function connected(installed = true) {
  await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
  const ws = FakeAgentWebSocket.latest();
  ws.open();
  await vi.waitFor(() =>
    expect(
      ws.sent.filter((frame) => frame.payload.type === "list_agents"),
    ).toHaveLength(2),
  );
  ws.emit({
    sessionId: null,
    channel: "control",
    seq: 0,
    payload: {
      type: "agents",
      agents: [
        {
          id: "codex",
          displayName: "Codex",
          installed,
          installHint: "Install codex-acp",
        },
      ],
      defaultWorkingDirectory: "/work/project",
    },
  });
  return ws;
}

async function created(ws: FakeAgentWebSocket) {
  await vi.waitFor(() =>
    expect(
      ws.sent.some((frame) => frame.payload.type === "create_session"),
    ).toBe(true),
  );
  const frame = ws.sent.find(
    (frame) => frame.payload.type === "create_session",
  );
  if (frame?.payload.type !== "create_session")
    throw new Error("Expected create_session");
  expect(frame.payload).toMatchObject({
    cwd: "/work/project/codex",
    config: [{ id: "model", value: "test-model" }],
  });
  ws.emit({
    sessionId: "s1",
    channel: "control",
    seq: 0,
    payload: {
      type: "session_created",
      requestId: frame.payload.requestId,
      session: {
        id: "s1",
        cli: "codex",
        cwd: "/work/project/codex",
        state: "starting",
        createdAt: 1,
        updatedAt: 1,
        lastSeq: 0,
      },
    },
  });
}

it("connects and creates a session on first send, waiting until it runs", async () => {
  const { args, onSession, store } = setup();
  const pending = prepareLocalAgent(args);
  const ws = await connected();
  await created(ws);
  ws.emitEvent({
    type: "state_changed",
    sessionId: "s1",
    seq: 1,
    at: 1,
    state: "running",
  });
  await pending;
  expect(onSession).toHaveBeenCalledExactlyOnceWith("s1");
  expect(store.getSnapshot().sessions.s1?.view.state).toBe("running");
  expect(
    ws.sent.filter((frame) => frame.payload.type === "prompt"),
  ).toHaveLength(0);

  const nextSend = prepareLocalAgent({ ...args, sessionId: "s1" });
  await vi.waitFor(() =>
    expect(
      ws.sent.filter((frame) => frame.payload.type === "list_agents"),
    ).toHaveLength(3),
  );
  ws.emit({
    sessionId: null,
    channel: "control",
    seq: 0,
    payload: {
      type: "agents",
      agents: [
        {
          id: "codex",
          displayName: "Codex",
          installed: true,
          installHint: "Install codex-acp",
        },
      ],
      defaultWorkingDirectory: "/work/project",
    },
  });
  await nextSend;
  expect(
    ws.sent.filter((frame) => frame.payload.type === "create_session"),
  ).toHaveLength(1);
});

it("requires existing local authorization without starting a connection", async () => {
  const { args } = setup();
  await expect(
    prepareLocalAgent({ ...args, consentToken: null }),
  ).rejects.toThrow("Allow local computer access");
  expect(FakeAgentWebSocket.instances).toHaveLength(0);
});

it("reports an absent CLI without creating a session", async () => {
  const { args } = setup();
  const pending = prepareLocalAgent(args);
  const rejected = expect(pending).rejects.toThrow("isn't installed");
  const ws = await connected(false);
  await rejected;
  expect(ws.sent.some((frame) => frame.payload.type === "create_session")).toBe(
    false,
  );
});

it("does not create a session after the conversation or selection changed", async () => {
  const { args } = setup();
  const pending = prepareLocalAgent({ ...args, isCurrent: () => false });
  const rejected = expect(pending).rejects.toThrow("changed");
  const ws = await connected();
  await rejected;
  expect(ws.sent.some((frame) => frame.payload.type === "create_session")).toBe(
    false,
  );
});

it("surfaces a login failure from session startup", async () => {
  const { args } = setup();
  const pending = prepareLocalAgent(args);
  const rejected = expect(pending).rejects.toThrow("Authentication required");
  const ws = await connected();
  await created(ws);
  ws.emitEvent({
    type: "error",
    sessionId: "s1",
    seq: 1,
    at: 1,
    code: "start_failed",
    message: "Authentication required",
  });
  ws.emitEvent({
    type: "state_changed",
    sessionId: "s1",
    seq: 2,
    at: 2,
    state: "crashed",
  });
  await rejected;
  expect(
    localAgentStartError(CODEX_AGENT, new Error("Authentication required")),
  ).toContain("codex login");
});

it("removes its subscription on cancellation", async () => {
  const { store } = setup();
  const subscribe = vi.spyOn(store, "subscribe");
  const unsubscribe = vi.fn();
  subscribe.mockReturnValue(unsubscribe);
  const controller = new AbortController();
  const pending = waitForAgentSnapshot(store, () => false, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow("timed out");
  expect(unsubscribe).toHaveBeenCalledOnce();
});
