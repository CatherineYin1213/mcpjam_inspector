import { describe, expect, it } from "vitest";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";
import { buildAgentSessionTraceEnvelope } from "../agent-session-timeline";

function ev(seq: number, at: number, body: Omit<AgentTraceEvent, "sessionId" | "seq" | "at">): AgentTraceEvent {
  return { sessionId: "s1", seq, at, ...body } as AgentTraceEvent;
}

describe("buildAgentSessionTraceEnvelope", () => {
  it("returns null before any events exist", () => {
    expect(buildAgentSessionTraceEnvelope([])).toBeNull();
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
    expect(envelope!.spans).toHaveLength(2);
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
