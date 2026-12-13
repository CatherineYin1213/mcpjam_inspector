import { describe, expect, it } from "vitest";
import type { AgentTraceEvent, AgentTraceEventBody } from "@/shared/agent-session-trace";
import { buildAgentSessionTraceEnvelope } from "../agent-session-timeline";

function ev(seq: number, at: number, body: AgentTraceEventBody): AgentTraceEvent {
  return { sessionId: "s1", seq, at, ...body };
}

describe("buildAgentSessionTraceEnvelope", () => {
  it("returns null before any events exist", () => {
    expect(buildAgentSessionTraceEnvelope([])).toBeNull();
  });

  it("attaches each streamed assistant reply to its own prompt without tool calls", () => {
    const trace = buildAgentSessionTraceEnvelope([
      ev(1, 1000, { type: "user_message", text: "what is your name?" }),
      ev(2, 5000, { type: "agent_message_chunk", text: "I’m " }),
      ev(3, 5200, { type: "agent_message_chunk", text: "Codex." }),
      ev(4, 5273, { type: "turn_usage", inputTokens: 10, outputTokens: 4, totalTokens: 14 }),
      ev(5, 5273, { type: "turn_end", stopReason: "end_turn" }),
      ev(6, 6000, { type: "user_message", text: "hi" }),
      ev(7, 6010, { type: "agent_message_chunk", text: "Hi! What can I help you with?" }),
      ev(8, 6020, { type: "turn_end", stopReason: "end_turn" }),
    ]);
    expect(trace?.messages).toEqual([
      { role: "user", content: "what is your name?" },
      { role: "assistant", content: [{ type: "text", text: "I’m Codex." }] },
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "text", text: "Hi! What can I help you with?" }] },
    ]);
    const responses = trace?.spans?.filter((span) => span.category === "llm");
    expect(responses).toHaveLength(2);
    expect(responses?.[0]).toMatchObject({ promptIndex: 0, messageStartIndex: 0, messageEndIndex: 1, startMs: 0, endMs: 4273, totalTokens: 14 });
    expect(responses?.[1]).toMatchObject({ promptIndex: 1, messageStartIndex: 2, messageEndIndex: 3, startMs: 5000, endMs: 5020 });
    expect(responses?.[1]?.totalTokens).toBeUndefined();
  });

  it("keeps the response row stable while assistant text is streaming", () => {
    const events = [
      ev(1, 1000, { type: "user_message", text: "hi" }),
      ev(2, 1100, { type: "agent_message_chunk", text: "Hello" }),
    ];
    const first = buildAgentSessionTraceEnvelope(events);
    const next = buildAgentSessionTraceEnvelope([
      ...events,
      ev(3, 1200, { type: "agent_message_chunk", text: " there" }),
    ]);
    const row = (trace: typeof first) => trace?.spans?.find((span) => span.category === "llm");
    expect(row(first)).toBeDefined();
    expect(row(next)?.id).toBe(row(first)?.id);
    expect(row(next)?.endMs).toBe(200);
  });

  it("projects turns, tool calls, and outputs into spans and messages", () => {
    const envelope = buildAgentSessionTraceEnvelope([
      ev(1, 1000, { type: "user_message", text: "Check package.json" }),
      ev(2, 1100, {
        type: "tool_call",
        toolCallId: "tc-1",
        title: "read_file",
        kind: "read",
        status: "in_progress",
        rawInput: { path: "package.json" },
      }),
      ev(3, 1250, {
        type: "tool_call_update",
        toolCallId: "tc-1",
        status: "completed",
        text: '{"name":"inspector"}',
      }),
      ev(4, 1400, {
        type: "agent_message_chunk",
        text: "The package name is inspector.",
      }),
      ev(5, 1500, { type: "turn_end", stopReason: "end_turn" }),
    ]);

    expect(envelope).not.toBeNull();
    expect(envelope!.traceVersion).toBe(1);
    expect(envelope!.spans).toHaveLength(3);
    const stepSpan = envelope!.spans!.find((s) => s.category === "step");
    const toolSpan = envelope!.spans!.find((s) => s.category === "tool");
    expect(stepSpan).toMatchObject({
      name: "Turn 1",
      startMs: 0,
      endMs: 500,
      status: "ok",
    });
    expect(toolSpan).toMatchObject({
      name: "read_file",
      parentId: stepSpan?.id,
      startMs: 100,
      endMs: 250,
      status: "ok",
      toolCallId: "tc-1",
    });
    expect(envelope!.messages).toHaveLength(4);
    expect(envelope!.transcriptKeys).toEqual({ 0: "1", 1: "2", 3: "4" });
  });

  it.each(["completed", "failed"] as const)(
    "keeps streamed input and output on a status-only %s update",
    (status) => {
      const trace = buildAgentSessionTraceEnvelope([
        ev(1, 1000, { type: "user_message", text: "Read package.json" }),
        ev(2, 1100, {
          type: "tool_call",
          toolCallId: "read",
          title: "read_file",
          kind: "read",
          rawInput: { path: "pack" },
        }),
        ev(3, 1150, {
          type: "tool_call_update",
          toolCallId: "read",
          rawInput: { path: "package.json" },
          text: "file contents",
        }),
        ev(4, 1250, { type: "tool_call_update", toolCallId: "read", status }),
      ]);

      expect(trace?.messages).toMatchObject([
        { role: "user" },
        { role: "assistant", content: [{ input: { path: "package.json" } }] },
        { role: "tool", content: [{ output: { value: "file contents" } }] },
      ]);
      expect(trace?.spans?.find((span) => span.category === "tool")).toMatchObject({
        status: status === "failed" ? "error" : "ok",
        endMs: 250,
        messageEndIndex: 2,
      });
    },
  );

  it("does not replace a structured result with a later display note", () => {
    const rawOutput = { structuredContent: { value: 713 } };
    const trace = buildAgentSessionTraceEnvelope([
      ev(1, 1000, { type: "user_message", text: "Look up the value" }),
      ev(2, 1100, { type: "tool_call", toolCallId: "t", title: "lookup" }),
      ev(3, 1200, { type: "tool_call_update", toolCallId: "t", rawOutput }),
      ev(4, 1300, {
        type: "tool_call_update",
        toolCallId: "t",
        status: "completed",
        text: "Done",
      }),
    ]);
    expect(trace?.messages.at(-1)).toMatchObject({
      role: "tool",
      content: [{ output: { value: rawOutput } }],
    });
  });

  it("marks failed tool calls and error events with status error", () => {
    const envelope = buildAgentSessionTraceEnvelope([
      ev(1, 1000, { type: "user_message", text: "Run tests" }),
      ev(2, 1050, {
        type: "tool_call",
        toolCallId: "tc-err",
        title: "bash",
        kind: "execute",
        status: "pending",
      }),
      ev(3, 1200, {
        type: "tool_call_update",
        toolCallId: "tc-err",
        status: "failed",
        rawOutput: { exitCode: 1 },
      }),
      ev(4, 1300, { type: "error", message: "Turn failed" }),
    ]);

    expect(envelope?.spans?.find((s) => s.category === "tool")?.status).toBe(
      "error",
    );
    expect(envelope?.spans?.find((s) => s.category === "error")).toMatchObject({
      name: "Turn failed",
      status: "error",
    });
  });
});
