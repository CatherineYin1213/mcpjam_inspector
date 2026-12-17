import { describe, expect, it } from "vitest";
import type {
  AgentTraceEvent,
  AgentTraceEventBody,
} from "@/shared/agent-session-trace";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
  matchingCommands,
  modeOption,
  nextModeValue,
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
  it("replays the servers for each connection, including an empty selection", () => {
    const attachedMcpServers = [{ name: "fixture", type: "http" as const }];
    const events: AgentTraceEventBody[] = [
      { type: "state_changed", state: "starting", attachedMcpServers },
      { type: "state_changed", state: "running" },
      { type: "state_changed", state: "awaiting_approval" },
      { type: "state_changed", state: "running" },
    ];
    expect(fold(events).attachedMcpServers).toEqual(attachedMcpServers);
    events.push({ type: "state_changed", state: "stopped" });
    expect(fold(events).attachedMcpServers).toBeUndefined();
    events.push(
      { type: "state_changed", state: "starting", attachedMcpServers: [] },
      { type: "state_changed", state: "running" },
    );
    expect(fold(events).attachedMcpServers).toEqual([]);
    const legacy = fold([{ type: "state_changed", state: "starting" }]);
    expect(legacy.attachedMcpServers).toBeUndefined();
  });

  it("sums token usage over the turns that report it", () => {
    const view = fold([
      {
        type: "turn_usage",
        inputTokens: 100,
        outputTokens: 10,
        totalTokens: 110,
        cachedReadTokens: 40,
      },
      { type: "turn_end", stopReason: "end_turn" },
      { type: "turn_usage", inputTokens: 50, outputTokens: 5, totalTokens: 55 },
    ]);
    expect(view.usageTotals).toEqual({
      turns: 2,
      inputTokens: 150,
      outputTokens: 15,
      totalTokens: 165,
      cachedReadTokens: 40,
    });
    expect(view.lastTurnUsage).toMatchObject({ totalTokens: 55 });
  });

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

  it.each(["text", "json"])(
    "retains both ACP result fields when %s arrives first",
    (first) => {
      const text = { text: "Summary" };
      const json = { rawOutput: { structuredContent: { value: 713 } } };
      const [initial, final] = first === "text" ? [text, json] : [json, text];
      const view = fold([
        { type: "tool_call", title: "Read file", toolCallId: "t1" },
        { type: "tool_call_update", toolCallId: "t1", ...initial },
        { type: "tool_call_update", toolCallId: "t1", ...final },
        { type: "tool_call_update", toolCallId: "t1", status: "completed" },
      ]);
      expect(view.items[0]).toMatchObject({
        status: "completed",
        output: text.text,
        rawOutput: json.rawOutput,
      });
    },
  );

  it("retains text and structured results supplied together across status updates", () => {
    const view = fold([
      { type: "tool_call", title: "Count records", toolCallId: "t1" },
      { type: "tool_call_update", toolCallId: "t1", text: "Done", rawOutput: 0 },
      { type: "tool_call_update", toolCallId: "t1", status: "completed" },
    ]);
    expect(view.items[0]).toMatchObject({ output: "Done", rawOutput: 0 });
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

describe("Claude Code session state", () => {
  const modeConfig = {
    type: "select" as const,
    id: "mode",
    name: "Mode",
    category: "mode",
    currentValue: "default",
    options: [
      { value: "default", name: "Manual" },
      { value: "acceptEdits", name: "Accept edits" },
      { value: "plan", name: "Plan" },
    ],
  };

  it("keeps settings, commands, usage and title from their events", () => {
    const view = fold([
      { type: "session_config", options: [modeConfig] },
      {
        type: "available_commands",
        commands: [{ name: "review", description: "Review a PR" }],
      },
      { type: "usage", used: 100, size: 1000, cost: { amount: 0.1, currency: "USD" } },
      { type: "usage", used: 200, size: 1000 },
      { type: "session_info", title: "Fix the build" },
    ]);
    expect(modeOption(view)?.currentValue).toBe("default");
    expect(view.commands).toHaveLength(1);
    expect(view.usage).toEqual({
      used: 200,
      size: 1000,
      cost: { amount: 0.1, currency: "USD" },
    });
    expect(view.title).toBe("Fix the build");
    expect(view.items).toEqual([]);
  });

  it("merges streamed tool input, names and diffs into one tool item", () => {
    const view = fold([
      {
        type: "tool_call",
        toolCallId: "t1",
        title: "Preparing file…",
        status: "pending",
        rawInput: {},
        toolName: "Write",
      },
      {
        type: "tool_call_update",
        toolCallId: "t1",
        title: "Write a.txt",
        rawInput: { file_path: "/w/a.txt", content: "hi" },
        diffs: [{ path: "/w/a.txt", oldText: null, newText: "hi" }],
      },
      { type: "tool_call_update", toolCallId: "t1", status: "completed" },
    ]);
    expect(view.items).toEqual([
      expect.objectContaining({
        kind: "tool",
        toolName: "Write",
        title: "Write a.txt",
        status: "completed",
        rawInput: { file_path: "/w/a.txt", content: "hi" },
        diffs: [{ path: "/w/a.txt", oldText: null, newText: "hi" }],
      }),
    ]);
  });

  it("cycles the mode the way Shift+Tab does, wrapping", () => {
    expect(nextModeValue(modeConfig)).toBe("acceptEdits");
    expect(nextModeValue({ ...modeConfig, currentValue: "plan" })).toBe("default");
  });

  it("matches slash commands only while the command name is being typed", () => {
    const commands = [
      { name: "review", description: "" },
      { name: "release-notes", description: "" },
      { name: "compact", description: "" },
    ];
    expect(matchingCommands(commands, "/re").map((c) => c.name)).toEqual([
      "review",
      "release-notes",
    ]);
    expect(matchingCommands(commands, "/").length).toBe(3);
    expect(matchingCommands(commands, "/review 12")).toEqual([]);
    expect(matchingCommands(commands, "please /re")).toEqual([]);
  });
});
