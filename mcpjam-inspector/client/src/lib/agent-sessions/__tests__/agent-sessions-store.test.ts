import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSessionSummary } from "@/shared/agent-session-protocol";
import {
  AgentSessionSocket,
  AgentSessionRequestError,
} from "../agent-session-socket";
import { AgentSessionsStore } from "../agent-sessions-store";
import { FakeAgentWebSocket, fakeWsFactory } from "./fake-agent-ws";

const NONCE = "n".repeat(32);

const summary: AgentSessionSummary = {
  id: "s1",
  cli: "claude-code",
  cwd: "/work/app",
  state: "starting",
  createdAt: 1,
  updatedAt: 1,
  lastSeq: 0,
};

function makeStore(projectId = "p1") {
  return new AgentSessionsStore(
    projectId,
    (options) =>
      new AgentSessionSocket({
        ...options,
        baseUrl: "ws://inspector.test",
        wsFactory: fakeWsFactory,
      }),
  );
}

async function connected(store: AgentSessionsStore) {
  store.connect(() => Promise.resolve(NONCE));
  await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
  const ws = FakeAgentWebSocket.latest();
  ws.open();
  return ws;
}

beforeEach(() => {
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("AgentSessionsStore", () => {
  it("opens one connection for simultaneous consented session subscriptions", async () => {
    const store = makeStore();
    const mint = vi.fn(async () => NONCE);
    const unsubscribeFirst = store.subscribeSession("first", vi.fn(), mint);
    const unsubscribeSecond = store.subscribeSession("second", vi.fn(), mint);
    expect(mint).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
    const ws = FakeAgentWebSocket.latest();
    ws.open();
    expect(ws.sent.filter((frame) => frame.payload.type === "resume").map((frame) => frame.sessionId)).toEqual(["first", "second"]);
    unsubscribeFirst();
    unsubscribeSecond();
    store.disconnect();
  });

  it("does not connect from a session subscription without machine authorization", () => {
    const store = makeStore();
    const unsubscribe = store.subscribeSession("first", vi.fn());
    expect(store.getSnapshot().status.kind).toBe("idle");
    expect(FakeAgentWebSocket.instances).toHaveLength(0);
    unsubscribe();
  });

  it("resumes both panes on one socket when an offline refresh recovers", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const store = makeStore();
    const mint = vi
      .fn(async () => NONCE)
      .mockRejectedValueOnce(new TypeError("Offline"));
    const first = store.subscribeSession("first", vi.fn(), mint);
    const second = store.subscribeSession("second", vi.fn(), mint);
    await vi.waitFor(() =>
      expect(store.getSnapshot().status.kind).toBe("closed"),
    );

    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    ws.open();
    expect(mint).toHaveBeenCalledTimes(2);
    const resumed = ws.sent.filter((frame) => frame.payload.type === "resume");
    expect(resumed.map((frame) => frame.sessionId)).toEqual([
      "first",
      "second",
    ]);
    expect(ws.sent.some((frame) => frame.payload.type === "prompt")).toBe(
      false,
    );
    first();
    second();
    store.disconnect();
  });

  it("reopens an existing socket lost offline without retrying a normal close", async () => {
    const store = makeStore();
    const mint = vi.fn(async () => NONCE);
    const stop = store.subscribeSession("first", vi.fn(), mint);
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    ws.open();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    ws.close(1006);
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(2),
    );
    const reopened = FakeAgentWebSocket.latest();
    reopened.open();
    online.mockReturnValue(false);
    reopened.close();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(mint).toHaveBeenCalledTimes(2);
    stop();
    store.disconnect();
  });

  it.each(["nonce", "close"])(
    "recovers when the %s failure arrives after connectivity returns",
    async (failure) => {
      const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
      const store = makeStore();
      const mint = vi.fn(async () => NONCE);
      if (failure === "nonce") {
        mint.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      }
      const stop = store.subscribeSession("first", vi.fn(), mint);
      if (failure === "close") {
        await vi.waitFor(() =>
          expect(FakeAgentWebSocket.instances).toHaveLength(1),
        );
        FakeAgentWebSocket.latest().open();
      }
      online.mockReturnValue(false);
      window.dispatchEvent(new Event("offline"));
      online.mockReturnValue(true);
      window.dispatchEvent(new Event("online"));
      expect(mint).toHaveBeenCalledOnce();
      if (failure === "close") FakeAgentWebSocket.latest().close(1006);
      await vi.waitFor(() => expect(mint).toHaveBeenCalledTimes(2));
      const retry = FakeAgentWebSocket.latest();
      retry.open();
      retry.close(1006);
      expect(mint).toHaveBeenCalledTimes(2);
      stop();
      store.disconnect();
    },
  );

  it("ignores a late offline failure after disconnect", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const store = makeStore();
    const mint = vi.fn(async () => {
      throw new TypeError("Offline");
    });
    const stop = store.subscribeSession("first", vi.fn(), mint);
    store.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getSnapshot().status.kind).toBe("idle");
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(mint).toHaveBeenCalledOnce();
    stop();
  });

  it("does not renew rejected consent or retry a pane that was closed offline", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const store = makeStore();
    const refused = vi
      .fn(async () => NONCE)
      .mockRejectedValue(
        new AgentSessionRequestError("local_consent_required", "No consent"),
      );
    const unsubscribe = store.subscribeSession("first", vi.fn(), refused);
    await vi.waitFor(() =>
      expect(store.getSnapshot().status.kind).toBe("closed"),
    );
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(refused).toHaveBeenCalledOnce();
    unsubscribe();

    online.mockReturnValue(false);
    const offline = vi
      .fn(async () => NONCE)
      .mockRejectedValue(new TypeError("Offline"));
    const close = store.subscribeSession("second", vi.fn(), offline);
    await vi.waitFor(() =>
      expect(store.getSnapshot().status.kind).toBe("closed"),
    );
    close();
    online.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(offline).toHaveBeenCalledOnce();
    store.disconnect();
  });

  it("connects with the nonce as the subprotocol and lists agents", async () => {
    const store = makeStore();
    const ws = await connected(store);
    expect(ws.url).toBe("ws://inspector.test/api/web/agent-sessions");
    expect(ws.protocols).toEqual([NONCE]);
    expect(store.getSnapshot().status).toEqual({ kind: "open" });
    expect(ws.sent[0]).toMatchObject({
      sessionId: null,
      channel: "control",
      payload: { type: "list_agents" },
    });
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
            installHint: "",
          },
        ],
      },
    });
    expect(store.getSnapshot().agents).toHaveLength(1);
  });

  it("starts a session, folds its events and sends prompts and decisions", async () => {
    const store = makeStore();
    const ws = await connected(store);
    const started = store.start("claude-code", "/work/app");
    const create = ws.sent.at(-1);
    expect(create?.payload.type).toBe("create_session");
    const requestId =
      create?.payload.type === "create_session" ? create.payload.requestId : "";
    ws.emit({
      sessionId: "s1",
      channel: "control",
      seq: 0,
      payload: { type: "session_created", requestId, session: summary },
    });
    await started;
    expect(store.getSnapshot().activeSessionId).toBe("s1");
    expect(localStorage.getItem("mcpjam-agent-session-active-v1:p1")).toBe(
      "s1",
    );

    ws.emitEvent({
      type: "state_changed",
      state: "running",
      sessionId: "s1",
      seq: 1,
      at: 1,
    });
    ws.emitEvent({
      type: "agent_message_chunk",
      text: "ok",
      sessionId: "s1",
      seq: 2,
      at: 2,
    });
    const view = store.getSnapshot().sessions.s1?.view;
    expect(view?.state).toBe("running");
    expect(view?.items).toMatchObject([{ kind: "agent", text: "ok" }]);

    store.prompt("s1", "do it");
    store.decide("s1", "r1", { outcome: "selected", optionId: "allow" });
    store.cancel("s1");
    expect(ws.sent.slice(-3)).toMatchObject([
      {
        sessionId: "s1",
        channel: "chat",
        payload: { type: "prompt", text: "do it" },
      },
      {
        sessionId: "s1",
        channel: "approval",
        payload: { type: "approval_decision", requestId: "r1" },
      },
      { sessionId: "s1", channel: "control", payload: { type: "cancel" } },
    ]);
  });

  it("rejects a start the server refuses, with the server's message", async () => {
    const store = makeStore();
    const ws = await connected(store);
    const started = store.start("codex", "/nope");
    const frameSeq = ws.sent.at(-1)?.seq;
    ws.emit({
      sessionId: null,
      channel: "control",
      seq: 0,
      payload: {
        type: "error",
        code: "invalid_cwd",
        message: "That folder does not exist.",
        inReplyTo: frameSeq,
      },
    });
    await expect(started).rejects.toBeInstanceOf(AgentSessionRequestError);
    await expect(started).rejects.toThrow("That folder does not exist.");
  });

  it("publishes a saved transcript once at its last sequence, then each live update", async () => {
    const store = makeStore();
    const ws = await connected(store);
    ws.emit({
      sessionId: null,
      channel: "control",
      seq: 0,
      payload: {
        type: "agents",
        agents: [],
        sessions: [{ ...summary, lastSeq: 200 }],
      },
    });
    const seen: (number | undefined)[] = [];
    const stop = store.subscribeSession("s1", () => {
      seen.push(store.getSnapshot().sessions.s1?.view.lastSeq);
    });
    for (let seq = 1; seq <= 201; seq++) {
      ws.emitEvent({
        type: "user_message",
        text: String(seq),
        sessionId: "s1",
        at: seq,
        seq,
      });
    }
    const view = store.getSnapshot().sessions.s1?.view;
    expect(view?.events).toHaveLength(201);
    expect(seen).toEqual([200, 201]);
    stop();
    store.disconnect();
  });

  it("waits for replay completion when history arrives before the session list", async () => {
    const store = makeStore();
    const ws = await connected(store);
    const listener = vi.fn();
    const stop = store.subscribeSession("s1", listener);
    const message = {
      type: "user_message",
      sessionId: "s1",
      text: "hi",
    } as const;
    ws.emitEvent({ ...message, seq: 1, at: 1 });
    ws.emitEvent({ ...message, seq: 2, at: 2 });
    expect(listener).not.toHaveBeenCalled();
    ws.emit({
      sessionId: "s1",
      channel: "control",
      seq: 0,
      payload: {
        type: "replay_complete",
        session: { ...summary, lastSeq: 2 },
      },
    });
    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot().sessions.s1?.view.lastSeq).toBe(2);
    ws.emitEvent({ ...message, seq: 3, at: 3 });
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    store.disconnect();
  });

  it("exposes a partial replay on close and resumes from its last applied event", async () => {
    const store = makeStore();
    const ws = await connected(store);
    ws.emit({
      sessionId: null,
      channel: "control",
      seq: 0,
      payload: {
        type: "agents",
        agents: [],
        sessions: [{ ...summary, lastSeq: 3 }],
      },
    });
    const listener = vi.fn();
    const stop = store.subscribeSession("s1", listener);
    const message = {
      type: "user_message",
      sessionId: "s1",
      text: "hi",
    } as const;
    ws.emitEvent({ ...message, seq: 1, at: 1 });
    expect(listener).not.toHaveBeenCalled();
    ws.close(1006);
    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot().sessions.s1?.view.lastSeq).toBe(1);
    store.connect(() => Promise.resolve(NONCE));
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(2),
    );
    const retry = FakeAgentWebSocket.latest();
    retry.open();
    expect(retry.sent).toContainEqual(
      expect.objectContaining({
        sessionId: "s1",
        payload: { type: "resume", afterSeq: 1 },
      }),
    );
    retry.emitEvent({ ...message, seq: 2, at: 2 });
    retry.emitEvent({ ...message, seq: 3, at: 3 });
    expect(
      store.getSnapshot().sessions.s1?.view.events.map((e) => e.seq),
    ).toEqual([1, 2, 3]);
    stop();
    store.disconnect();
  });

  it("resumes followed sessions after the last seq on reconnect", async () => {
    localStorage.setItem("mcpjam-agent-session-active-v1:p1", "s1");
    const store = makeStore();
    const first = await connected(store);
    expect(first.sent).toContainEqual(
      expect.objectContaining({
        sessionId: "s1",
        payload: { type: "resume", afterSeq: 0 },
      }),
    );
    first.emitEvent({
      type: "user_message",
      text: "hi",
      sessionId: "s1",
      seq: 7,
      at: 7,
    });
    first.close(1006, "");
    expect(store.getSnapshot().status.kind).toBe("closed");

    store.connect(() => Promise.resolve(NONCE));
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(2),
    );
    const second = FakeAgentWebSocket.latest();
    second.open();
    expect(second.sent).toContainEqual(
      expect.objectContaining({
        sessionId: "s1",
        payload: { type: "resume", afterSeq: 7 },
      }),
    );
  });

  it("forgets a remembered session the server no longer has", async () => {
    localStorage.setItem("mcpjam-agent-session-active-v1:p1", "gone");
    const store = makeStore();
    const ws = await connected(store);
    ws.emit({
      sessionId: "gone",
      channel: "control",
      seq: 0,
      payload: {
        type: "error",
        code: "unknown_session",
        message: "No such agent session.",
      },
    });
    expect(store.getSnapshot().activeSessionId).toBeNull();
    expect(
      localStorage.getItem("mcpjam-agent-session-active-v1:p1"),
    ).toBeNull();
    expect(store.getSnapshot().notice).toBeNull();
  });

  it("reports a refused handshake and a failed mint as closed", async () => {
    const store = makeStore();
    const ws = await connected(store);
    ws.close(4401, "Invalid or expired agent session token.");
    expect(store.getSnapshot().status).toEqual({
      kind: "closed",
      message: "Invalid or expired agent session token.",
    });

    const other = makeStore("p2");
    other.connect(() =>
      Promise.reject(new Error("Couldn't start agent sessions: no consent")),
    );
    await vi.waitFor(() =>
      expect(other.getSnapshot().status).toEqual({
        kind: "closed",
        message: "Couldn't start agent sessions: no consent",
      }),
    );
  });

  it("shows a notice instead of throwing when the socket is not open", async () => {
    const store = makeStore();
    const ws = await connected(store);
    ws.close(1006, "");
    store.prompt("s1", "hello");
    expect(store.getSnapshot().notice).toMatch(/aren't connected/);
  });
});
