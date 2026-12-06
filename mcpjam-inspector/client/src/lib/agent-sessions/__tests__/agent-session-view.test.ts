import { describe, expect, it } from "vitest";
import type {
  AgentTraceEvent,
  AgentTraceEventBody,
} from "@/shared/agent-session-trace";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
  pendingApprovals,
  type AgentSessionView,
} from "../agent-session-view";

function fold(bodies: AgentTraceEventBody[]): AgentSessionView {
  return bodies.reduce<AgentSessionView>(
    (view, body, index) =>
      applyAgentTraceEvent(view, {
        ...body,
        sessionId: "s1",
        seq: index + 1,
        at: 1_000 + index,
      } as AgentTraceEvent),
    emptyAgentSessionView("s1"),
  );
}

describe("applyAgentTraceEvent", () => {
  it("streams consecutive agent chunks into one message", () => {
    const view = fold([
      { type: "user_message", text: "hi" },
      { type: "agent_message_chunk", text: "Hel" },
      { type: "agent_message_chunk", text: "lo" },
      { type: "turn_end", stopReason: "end_turn" },
    ]);
    expect(view.items.map((item) => item.kind)).toEqual([
      "user",
      "agent",
      "turn_end",
    ]);
    expect(view.items[1]).toMatchObject({ kind: "agent", text: "Hello" });
    expect(view.turnActive).toBe(false);
    expect(view.lastSeq).toBe(4);
  });

  it("starts a new message when the message id changes", () => {
    const view = fold([
      { type: "agent_message_chunk", text: "a", messageId: "m1" },
      { type: "agent_message_chunk", text: "b", messageId: "m2" },
    ]);
    expect(view.items).toHaveLength(2);
  });

  it("merges tool call updates into the call they belong to", () => {
    const view = fold([
      { type: "user_message", text: "read it" },
      {
        type: "tool_call",
        toolCallId: "t1",
        title: "Read file",
        kind: "read",
        status: "pending",
        rawInput: { path: "a.ts" },
      },
      { type: "agent_thought_chunk", text: "thinking" },
      {
        type: "tool_call_update",
        toolCallId: "t1",
        status: "completed",
        text: "contents",
      },
    ]);
    const tool = view.items.find((item) => item.kind === "tool");
    expect(tool).toMatchObject({
      title: "Read file",
      status: "completed",
      output: "contents",
      rawInput: { path: "a.ts" },
    });
    expect(view.items.filter((item) => item.kind === "tool")).toHaveLength(1);
    expect(view.turnActive).toBe(true);
  });

  it("tracks approvals until they are resolved", () => {
    const options = [
      { optionId: "allow", name: "Allow", kind: "allow_once" as const },
      { optionId: "deny", name: "Reject", kind: "reject_once" as const },
    ];
    const asked = fold([
      {
        type: "permission_request",
        requestId: "r1",
        toolCallId: "t1",
        options,
      },
    ]);
    expect(pendingApprovals(asked)).toHaveLength(1);
    const answered = applyAgentTraceEvent(asked, {
      type: "permission_resolved",
      requestId: "r1",
      outcome: { outcome: "selected", optionId: "allow" },
      sessionId: "s1",
      seq: 2,
      at: 2,
    });
    expect(pendingApprovals(answered)).toHaveLength(0);
    expect(answered.items[0]).toMatchObject({
      outcome: { outcome: "selected", optionId: "allow" },
    });
  });

  it("ignores events it has already applied", () => {
    const view = fold([{ type: "user_message", text: "once" }]);
    const replayed = applyAgentTraceEvent(view, {
      type: "user_message",
      text: "once",
      sessionId: "s1",
      seq: 1,
      at: 1,
    });
    expect(replayed).toBe(view);
  });

  it("ends the turn on an error and records a crash", () => {
    const view = fold([
      { type: "state_changed", state: "running" },
      { type: "user_message", text: "go" },
      { type: "error", message: "agent exited", code: "agent_exited" },
      { type: "state_changed", state: "crashed", reason: "exit code 1" },
    ]);
    expect(view.turnActive).toBe(false);
    expect(view.state).toBe("crashed");
    expect(view.items.at(-1)).toMatchObject({
      kind: "ended",
      state: "crashed",
      reason: "exit code 1",
    });
  });

  it("keeps the latest plan outside the transcript", () => {
    const view = fold([
      {
        type: "plan",
        entries: [{ content: "step", priority: "high", status: "pending" }],
      },
    ]);
    expect(view.plan).toHaveLength(1);
    expect(view.items).toHaveLength(0);
  });
});
