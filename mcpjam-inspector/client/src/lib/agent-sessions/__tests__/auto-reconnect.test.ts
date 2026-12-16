import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSessionSummary } from "@/shared/agent-session-protocol";
import {
  AGENT_SESSION_IDLE_REASON,
  AGENT_SESSION_INTERRUPTED_REASON,
  AGENT_SESSION_SHUTDOWN_REASON,
  type AgentTraceEvent,
  type AgentTraceEventBody,
} from "@/shared/agent-session-trace";
import { AgentSessionSocket } from "../agent-session-socket";
import { AgentSessionsStore } from "../agent-sessions-store";
import { latestSessionEnding, shouldAutoReconnect } from "../auto-reconnect";
import { FakeAgentWebSocket, fakeWsFactory } from "./fake-agent-ws";

const NONCE = "n".repeat(32);
const SESSION = "s1";

let seq = 0;
function event(body: AgentTraceEventBody): AgentTraceEvent {
  seq += 1;
  return { ...body, sessionId: SESSION, seq, at: seq } as AgentTraceEvent;
}

const summary: AgentSessionSummary = {
  id: SESSION,
  cli: "codex",
  cwd: "/work/app",
  state: "crashed",
  createdAt: 1,
  updatedAt: 1,
  lastSeq: 0,
};

function makeStore() {
  return new AgentSessionsStore(
    "p1",
    (options) =>
      new AgentSessionSocket({
        ...options,
        baseUrl: "ws://inspector.test",
        wsFactory: fakeWsFactory,
      }),
  );
}

/** A pane subscription that keeps SESSION alive, on an open socket. */
async function paneOnOpenSocket(store: AgentSessionsStore) {
  const unsubscribe = store.subscribeSession(
    SESSION,
    vi.fn(),
    async () => NONCE,
    () => ({ config: [{ id: "model", value: "gpt-6.1" }] }),
  );
  await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
  const ws = FakeAgentWebSocket.latest();
  ws.open();
  return { ws, unsubscribe };
}

function replay(ws: FakeAgentWebSocket, events: AgentTraceEvent[]) {
  for (const item of events) ws.emitEvent(item);
  ws.emit({
    sessionId: SESSION,
    channel: "control",
    seq: 0,
    payload: { type: "replay_complete", session: summary },
  });
}

function connectResumes(ws: FakeAgentWebSocket) {
  return ws.sent.filter(
    (frame) =>
      frame.payload.type === "resume" &&
      "connect" in frame.payload &&
      frame.payload.connect === true,
  );
}

beforeEach(() => {
  seq = 0;
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
});

describe("latestSessionEnding", () => {
  it("reports the last ending with the error recorded for it", () => {
    const events = [
      event({ type: "state_changed", state: "starting" }),
      event({ type: "error", message: "boom", code: "start_failed" }),
      event({ type: "state_changed", state: "crashed", reason: "boom" }),
    ];
    expect(latestSessionEnding(events)).toEqual({
      seq: 3,
      state: "crashed",
      reason: "boom",
      errorCode: "start_failed",
    });
  });

  it("is null once the session runs again", () => {
    const events = [
      event({ type: "state_changed", state: "crashed" }),
      event({ type: "state_changed", state: "running" }),
    ];
    expect(latestSessionEnding(events)).toBeNull();
  });
});

describe("shouldAutoReconnect", () => {
  const fresh = { attempts: 0, answeredSeq: 0 };

  it("starts only for sessions the Inspector restart ended", () => {
    for (const reason of [
      AGENT_SESSION_INTERRUPTED_REASON,
      AGENT_SESSION_SHUTDOWN_REASON,
    ]) {
      expect(
        shouldAutoReconnect({ seq: 1, state: "crashed", reason }, fresh),
      ).toBe(true);
    }
    // Stopped because no page used it: the pane coming back restores it.
    expect(
      shouldAutoReconnect(
        { seq: 1, state: "stopped", reason: AGENT_SESSION_IDLE_REASON },
        fresh,
      ),
    ).toBe(true);
    expect(
      shouldAutoReconnect({ seq: 1, state: "stopped", reason: "Stopped." }, fresh),
    ).toBe(false);
    expect(
      shouldAutoReconnect({ seq: 1, state: "crashed", reason: "exit 1" }, fresh),
    ).toBe(false);
  });

  it("retries a new failure, but not one a retry cannot fix", () => {
    const tried = { attempts: 1, answeredSeq: 1 };
    const failure = { seq: 4, state: "crashed" as const, reason: "boom" };
    expect(shouldAutoReconnect({ ...failure, errorCode: "start_failed" }, tried)).toBe(true);
    expect(shouldAutoReconnect({ ...failure, errorCode: "agent_unavailable" }, tried)).toBe(false);
    expect(shouldAutoReconnect({ ...failure, seq: 1 }, tried)).toBe(false);
  });

  it("stops after three tries", () => {
    const failure = { seq: 9, state: "crashed" as const };
    expect(shouldAutoReconnect(failure, { attempts: 2, answeredSeq: 5 })).toBe(true);
    expect(shouldAutoReconnect(failure, { attempts: 3, answeredSeq: 5 })).toBe(false);
  });
});

describe("AgentSessionsStore auto-reconnect", () => {
  it("restores a pane's session the Inspector restart ended, with its options", async () => {
    const store = makeStore();
    const { ws, unsubscribe } = await paneOnOpenSocket(store);
    replay(ws, [
      event({ type: "state_changed", state: "running" }),
      event({
        type: "state_changed",
        state: "crashed",
        reason: AGENT_SESSION_INTERRUPTED_REASON,
      }),
    ]);
    expect(connectResumes(ws)).toHaveLength(1);
    expect(connectResumes(ws)[0]?.payload).toMatchObject({
      config: [{ id: "model", value: "gpt-6.1" }],
    });
    unsubscribe();
    store.disconnect();
  });

  it("leaves a session the user stopped alone", async () => {
    const store = makeStore();
    const { ws, unsubscribe } = await paneOnOpenSocket(store);
    replay(ws, [
      event({ type: "state_changed", state: "stopped", reason: "Stopped by the user." }),
    ]);
    expect(connectResumes(ws)).toHaveLength(0);
    unsubscribe();
    store.disconnect();
  });

  it("does not act on history while it is still replaying", async () => {
    const store = makeStore();
    const { ws, unsubscribe } = await paneOnOpenSocket(store);
    ws.emitEvent(
      event({
        type: "state_changed",
        state: "crashed",
        reason: AGENT_SESSION_INTERRUPTED_REASON,
      }),
    );
    ws.emitEvent(event({ type: "state_changed", state: "running" }));
    expect(connectResumes(ws)).toHaveLength(0);
    unsubscribe();
    store.disconnect();
  });

  it("tries at most three times, each after the previous one fails", async () => {
    const store = makeStore();
    const { ws, unsubscribe } = await paneOnOpenSocket(store);
    replay(ws, [
      event({
        type: "state_changed",
        state: "crashed",
        reason: AGENT_SESSION_SHUTDOWN_REASON,
      }),
    ]);
    for (let failure = 0; failure < 4; failure += 1) {
      ws.emitEvent(event({ type: "state_changed", state: "starting" }));
      ws.emitEvent(event({ type: "error", message: "boom", code: "start_failed" }));
      ws.emitEvent(event({ type: "state_changed", state: "crashed", reason: "boom" }));
    }
    expect(connectResumes(ws)).toHaveLength(3);
    unsubscribe();
    store.disconnect();
  });

  it("ignores sessions no pane asked to keep alive", async () => {
    const store = makeStore();
    store.connect(() => Promise.resolve(NONCE), SESSION);
    await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
    const ws = FakeAgentWebSocket.latest();
    ws.open();
    replay(ws, [
      event({
        type: "state_changed",
        state: "crashed",
        reason: AGENT_SESSION_INTERRUPTED_REASON,
      }),
    ]);
    expect(connectResumes(ws)).toHaveLength(0);
    store.disconnect();
  });
});
