import { describe, expect, it, vi } from "vitest";
import { controlFrame } from "@/shared/agent-session-protocol";
import { AgentSessionClient } from "../agent-session-client";
import { FakeAgentSocket, session } from "./helpers/agent-session-socket";

async function setup() {
  const sockets: FakeAgentSocket[] = [];
  const mintNonce = vi.fn(async () => `nonce-${sockets.length}`);
  const client = new AgentSessionClient("project", {
    mintNonce,
    openSocket: () => {
      const socket = new FakeAgentSocket();
      sockets.push(socket);
      return socket;
    },
  });
  await client.connect();
  const socket = sockets[0];
  socket.open();
  client.create("/work");
  socket.created();
  return { client, socket, sockets, mintNonce };
}

describe("local agent browser client", () => {
  it("automatically reconnects a saved conversation after replay, without resending prompts", async () => {
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
      loadSession: () => "s1",
    });
    const unsubscribe = client.subscribeAndReconnect(() => {});
    await Promise.resolve();
    socket.open();
    socket.event(1, { type: "state_changed", state: "stopped" });
    const replay = controlFrame("s1", {
      type: "replay_complete",
      session: { ...session, state: "stopped", lastSeq: 1 },
    });
    socket.receive(replay);
    expect(socket.frames.at(-1)?.payload).toEqual({
      type: "resume",
      afterSeq: 1,
      connect: true,
    });
    socket.receive(replay);
    expect(
      socket.frames.filter(
        (frame) => frame.payload.type === "resume" && frame.payload.connect,
      ),
    ).toHaveLength(1);
    socket.event(2, { type: "state_changed", state: "starting" });
    socket.event(3, { type: "state_changed", state: "running" });
    expect(client.getSnapshot().session?.state).toBe("running");
    expect(
      socket.frames.some(
        (frame) =>
          frame.payload.type === "prompt" ||
          frame.payload.type === "create_session",
      ),
    ).toBe(false);
    unsubscribe();
  });

  it("waits for disconnect before creating a separate conversation", async () => {
    const { client, socket } = await setup();
    client.create("/new-folder");
    expect(socket.frames.at(-1)?.payload).toEqual({ type: "stop" });
    expect(
      socket.frames.filter((frame) => frame.payload.type === "create_session"),
    ).toHaveLength(1);
    socket.event(2, { type: "state_changed", state: "stopped" });
    expect(socket.frames.at(-1)?.payload).toMatchObject({
      type: "create_session",
      cwd: "/new-folder",
    });
  });
  it("keeps drafts until acknowledged and prevents duplicate submissions", async () => {
    const { client, socket } = await setup();
    client.setDraft("hello");
    client.prompt();
    client.prompt();
    expect(client.getSnapshot().draft).toBe("hello");
    expect(
      socket.frames.filter((frame) => frame.payload.type === "prompt"),
    ).toHaveLength(1);
    socket.event(2, { type: "user_message", text: "hello" });
    expect(client.getSnapshot().draft).toBe("");
    socket.event(3, { type: "agent_message_chunk", text: "Hi" });
    socket.event(4, { type: "agent_message_chunk", text: " there" });
    socket.event(5, { type: "turn_end", stopReason: "end_turn" });
    expect(client.getSnapshot().view.items.at(-1)).toMatchObject({
      text: "Hi there",
    });
    expect(client.getSnapshot().view.busy).toBe(false);
  });

  it("mints a new nonce, replays missing events without duplicates, and never resends prompts", async () => {
    const { client, socket, sockets, mintNonce } = await setup();
    client.setDraft("read file");
    client.prompt();
    socket.event(2, { type: "user_message", text: "read file" });
    socket.event(3, { type: "agent_message_chunk", text: "A" });
    socket.onclose?.(new CloseEvent("close"));
    expect(client.getSnapshot().connection).toBe("offline");
    await client.connect();
    const resumed = sockets[1];
    resumed.open();
    expect(mintNonce).toHaveBeenCalledTimes(2);
    expect(resumed.frames.at(-1)?.payload).toEqual({
      type: "resume",
      afterSeq: 3,
    });
    resumed.event(3, { type: "agent_message_chunk", text: "A" });
    resumed.event(4, { type: "agent_message_chunk", text: "B" });
    resumed.receive(
      controlFrame("s1", {
        type: "replay_complete",
        session: { ...session, state: "running", lastSeq: 5 },
      }),
    );
    expect(resumed.frames.at(-1)?.payload).toEqual({
      type: "resume",
      afterSeq: 4,
    });
    resumed.event(5, { type: "turn_end", stopReason: "end_turn" });
    resumed.receive(
      controlFrame("s1", {
        type: "replay_complete",
        session: { ...session, state: "running", lastSeq: 5 },
      }),
    );
    socket.event(6, { type: "agent_message_chunk", text: "STALE" });
    expect(client.getSnapshot().view.items.at(-1)).toMatchObject({
      text: "AB",
    });
    expect(client.getSnapshot().connection).toBe("connected");
    expect(
      resumed.frames.some((frame) => frame.payload.type === "prompt"),
    ).toBe(false);
  });

  it("relays exact approval options and keeps the request until server resolution", async () => {
    const { client, socket } = await setup();
    socket.event(2, {
      type: "permission_request",
      requestId: "r1",
      toolCallId: "t1",
      options: [
        { optionId: "reject-42", kind: "reject_once", name: "Reject once" },
      ],
    });
    client.decide("r1", { outcome: "selected", optionId: "reject-42" });
    client.decide("r1", { outcome: "selected", optionId: "reject-42" });
    expect(
      socket.frames.filter(
        (frame) => frame.payload.type === "approval_decision",
      ),
    ).toHaveLength(1);
    expect(socket.frames.at(-1)?.payload).toMatchObject({
      outcome: { outcome: "selected", optionId: "reject-42" },
    });
    expect(client.getSnapshot().view.approvals).toHaveLength(1);
    socket.event(3, {
      type: "permission_resolved",
      requestId: "r1",
      outcome: { outcome: "selected", optionId: "reject-42" },
    });
    expect(client.getSnapshot().view.approvals).toHaveLength(0);
  });

  it("preserves a refused prompt and allows the user to retry", async () => {
    const { client, socket } = await setup();
    client.setDraft("hello");
    client.prompt();
    socket.receive(
      controlFrame("s1", {
        type: "error",
        code: "session_not_running",
        message: "raw diagnostic",
        inReplyTo: socket.frames.at(-1)?.seq,
      }),
    );
    expect(client.getSnapshot()).toMatchObject({
      draft: "hello",
      pending: null,
      error: "session_not_running",
    });
  });

  it("clears a delivered draft when its acknowledgement arrives only in replay", async () => {
    const { client, socket, sockets } = await setup();
    client.setDraft("delivered before disconnect");
    client.prompt();
    socket.onclose?.(new CloseEvent("close"));
    await client.connect();
    sockets[1].open();
    sockets[1].event(2, {
      type: "user_message",
      text: "delivered before disconnect",
    });
    expect(client.getSnapshot().draft).toBe("");
    expect(client.getSnapshot().view.busy).toBe(true);
    expect(
      sockets[1].frames.some((frame) => frame.payload.type === "prompt"),
    ).toBe(false);
  });

  it("does not advance past a missing event", async () => {
    const { client, socket } = await setup();
    socket.event(3, { type: "agent_message_chunk", text: "gap" });
    expect(client.getSnapshot()).toMatchObject({
      connection: "offline",
      error: "protocol",
      view: { lastSeq: 1 },
    });
  });

  it("cancels a turn without ending the session", async () => {
    const { client, socket } = await setup();
    socket.event(2, { type: "user_message", text: "work" });
    client.control("cancel");
    expect(socket.frames.at(-1)?.payload.type).toBe("cancel");
    socket.event(3, { type: "turn_end", stopReason: "cancelled" });
    expect(client.getSnapshot()).toMatchObject({
      pending: null,
      session: { state: "running" },
      view: { busy: false },
    });
  });

  it("ignores a shared stop after Codex finished and accepts the next prompt", async () => {
    const { client, socket } = await setup();
    client.prompt("first");
    socket.event(2, { type: "user_message", text: "first" });
    socket.event(3, { type: "turn_end", stopReason: "end_turn" });
    client.control("cancel");
    expect(client.getSnapshot().pending).toBeNull();
    expect(socket.frames.some((frame) => frame.payload.type === "cancel")).toBe(
      false,
    );
    expect(client.prompt("second")).toBe(true);
  });

  it("keeps storage failures visible through running events and prompts until saving succeeds", async () => {
    const socket = new FakeAgentSocket();
    const saveSession = vi.fn(() => false);
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
      saveSession,
    });
    await client.connect();
    socket.open();
    client.create("/work");
    socket.created();
    expect(client.getSnapshot().recoveryError).toContain("Couldn't save");
    expect(client.prompt("hello")).toBe(true);
    socket.event(2, { type: "user_message", text: "hello" });
    socket.event(3, { type: "agent_message_chunk", text: "Hi" });
    socket.event(4, { type: "turn_end", stopReason: "end_turn" });
    expect(client.getSnapshot().view.items.at(-1)).toMatchObject({
      text: "Hi",
    });
    expect(client.getSnapshot().recoveryError).not.toBeNull();
    saveSession.mockReturnValue(true);
    client.retrySavingSession();
    expect(saveSession).toHaveBeenLastCalledWith("project", "s1");
    expect(client.getSnapshot().recoveryError).toBeNull();
  });

  it("discards a nonce resolving after the pane was closed", async () => {
    let resolveNonce: (nonce: string) => void = () => {
      throw new Error("not initialized");
    };
    const mintNonce = () =>
      new Promise<string>((resolve) => {
        resolveNonce = resolve;
      });
    const openSocket = vi.fn(() => new FakeAgentSocket());
    const client = new AgentSessionClient("project", { mintNonce, openSocket });
    const unsubscribe = client.subscribe(() => undefined);
    const connecting = client.connect();
    unsubscribe();
    resolveNonce("fresh");
    await connecting;
    expect(openSocket).not.toHaveBeenCalled();
  });

  it("restores a remembered session from the beginning after a remount", async () => {
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
      loadSession: () => "s1",
    });
    await client.connect();
    socket.open();
    expect(socket.frames.at(-1)?.payload).toEqual({
      type: "resume",
      afterSeq: 0,
    });
    expect(client.getSnapshot().connection).toBe("restoring");
    socket.event(1, { type: "state_changed", state: "running" });
    socket.receive(
      controlFrame("s1", {
        type: "replay_complete",
        session: { ...session, state: "running", lastSeq: 1 },
      }),
    );
    expect(client.getSnapshot()).toMatchObject({
      connection: "connected",
      session: { id: "s1", state: "running" },
    });
  });
});

describe("shared composer delivery", () => {
  it("accepts one shared message, refuses duplicate or offline delivery, and keeps independent drafts", async () => {
    const { client, socket } = await setup();
    client.setDraft("separate draft");
    expect(client.prompt("shared message")).toBe(true);
    expect(client.prompt("shared message")).toBe(false);
    socket.event(2, { type: "user_message", text: "shared message" });
    expect(client.getSnapshot().draft).toBe("separate draft");
    client.disconnect();
    expect(client.prompt("offline message")).toBe(false);
    expect(
      socket.frames.filter((frame) => frame.payload.type === "prompt"),
    ).toHaveLength(1);
  });

  it("clearing chat stops the old local session and prevents reconnect from restoring it", async () => {
    const { client, socket, sockets } = await setup();
    client.reset();
    expect(socket.frames.at(-1)?.payload.type).toBe("stop");
    expect(client.getSnapshot().session).toBeNull();
    expect(client.getSnapshot().view.items).toEqual([]);
    await client.connect();
    sockets[1].open();
    expect(
      sockets[1].frames.some((frame) => frame.payload.type === "resume"),
    ).toBe(false);
  });
});
