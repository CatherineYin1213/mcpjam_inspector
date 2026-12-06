import { describe, expect, it } from "vitest";
import type { AgentTraceEventBody } from "@/shared/agent-session-trace";
import { buildAgentSessionRaw } from "../agent-session-raw";

function project(bodies: AgentTraceEventBody[]) {
  const source = bodies.map((body, index) => ({
    ...body,
    sessionId: "private-session",
    seq: index + 1,
    at: index * 100,
  }));
  const before = JSON.stringify(source);
  const result = buildAgentSessionRaw(source);
  expect(JSON.stringify(source)).toBe(before);
  return result;
}

describe("Codex conversation JSON", () => {
  it("keeps messages and reasoning, merging stream chunks without lifecycle or approval records", () => {
    const result = project([
      { type: "state_changed", state: "running" },
      { type: "user_message", text: "hello" },
      { type: "agent_thought_chunk", text: "Think " },
      { type: "agent_thought_chunk", text: "first" },
      { type: "agent_message_chunk", text: "Hel" },
      { type: "agent_message_chunk", text: "lo" },
      {
        type: "permission_request",
        requestId: "p",
        toolCallId: "t",
        options: [],
      },
      {
        type: "permission_resolved",
        requestId: "p",
        outcome: { outcome: "cancelled" },
      },
      { type: "turn_end", stopReason: "end_turn" },
      { type: "state_changed", state: "stopped" },
    ]);
    expect(result).toEqual({
      system: null,
      tools: null,
      messages: [
        { role: "user", content: "hello" },
        {
          role: "assistant",
          content: [
            { type: "reasoning", text: "Think first" },
            { type: "text", text: "Hello" },
          ],
        },
      ],
    });
  });

  it("keeps parallel call/result order and original IDs, without making up a pending result", () => {
    const result = project([
      { type: "user_message", text: "read files" },
      {
        type: "tool_call",
        toolCallId: "a",
        title: "Read A",
        rawInput: { path: "a" },
      },
      {
        type: "tool_call",
        toolCallId: "b",
        title: "Read B",
        rawInput: { path: "b" },
      },
      { type: "tool_call_update", toolCallId: "a", status: "in_progress" },
      {
        type: "tool_call_update",
        toolCallId: "b",
        status: "completed",
        rawOutput: { text: "B" },
      },
      {
        type: "tool_call_update",
        toolCallId: "a",
        status: "failed",
        text: "Missing file",
      },
    ]);
    expect(result.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "assistant",
      "tool",
      "tool",
    ]);
    expect(result.messages[1]?.content).toEqual([
      {
        type: "tool-call",
        toolCallId: "a",
        title: "Read A",
        arguments: { path: "a" },
      },
    ]);
    expect(result.messages[3]?.content).toEqual([
      {
        type: "tool-result",
        toolCallId: "b",
        status: "completed",
        output: { text: "B" },
      },
    ]);
    expect(result.messages[4]?.content).toEqual([
      {
        type: "tool-result",
        toolCallId: "a",
        status: "failed",
        text: "Missing file",
      },
    ]);
    expect(
      project([{ type: "tool_call", toolCallId: "x", title: "Pending" }])
        .messages,
    ).toHaveLength(1);
  });

  it("coalesces updates but never overwrites a previous turn that reused a tool ID", () => {
    const result = project([
      { type: "user_message", text: "first" },
      { type: "tool_call", toolCallId: "t", title: "Read" },
      { type: "tool_call_update", toolCallId: "t", text: "partial" },
      {
        type: "tool_call_update",
        toolCallId: "t",
        status: "completed",
        text: "final",
      },
      { type: "turn_end", stopReason: "end_turn" },
      { type: "user_message", text: "second" },
      { type: "tool_call", toolCallId: "t", title: "Read again" },
      {
        type: "tool_call_update",
        toolCallId: "t",
        status: "completed",
        rawOutput: 0,
      },
    ]);
    const results = result.messages.filter(
      (message) => message.role === "tool",
    );
    expect(results).toHaveLength(2);
    expect(results[0]?.content).toEqual([
      {
        type: "tool-result",
        toolCallId: "t",
        status: "completed",
        text: "final",
      },
    ]);
    expect(results[1]?.content).toEqual([
      { type: "tool-result", toolCallId: "t", status: "completed", output: 0 },
    ]);
  });

  it("preserves returned images, plans and errors, and keeps distinct assistant messages separate", () => {
    const image = { mimeType: "image/png" as const, data: "iVBORw0KGgoAAAANS" };
    const result = project([
      {
        type: "agent_message_chunk",
        messageId: "m1",
        text: "Image",
        images: [image],
      },
      { type: "agent_message_chunk", messageId: "m2", text: "Next" },
      {
        type: "plan",
        entries: [{ content: "Draw", priority: "high", status: "completed" }],
      },
      { type: "error", message: "Failed", code: "tool_error" },
    ]);
    expect(result.messages).toHaveLength(4);
    expect(result.messages[0]?.content).toContainEqual({
      type: "image",
      ...image,
    });
    expect(result.messages[1]?.content).toEqual([
      { type: "text", text: "Next" },
    ]);
    expect(result.messages[3]?.content).toEqual([
      { type: "error", text: "Failed", code: "tool_error" },
    ]);
  });
});
