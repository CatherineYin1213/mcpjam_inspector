import { describe, expect, it } from "vitest";
import type {
  AgentTraceEvent,
  AgentTraceEventBody,
} from "@/shared/agent-session-trace";
import { buildAgentSessionTimeline } from "../agent-session-timeline";
import {
  applyAgentEvent,
  buildAgentSessionView,
  emptyAgentView,
} from "../agent-session-view";

function events(
  entries: Array<[number, AgentTraceEventBody]>,
): AgentTraceEvent[] {
  return entries.map(([at, body], index) => ({
    ...body,
    at,
    seq: index + 1,
    sessionId: "s1",
  }));
}

describe("agent timeline projection", () => {
  it("groups streaming chunks and tool updates while preserving timings and tool IO", () => {
    const source = events([
      [0, { type: "state_changed", state: "running" }],
      [1000, { type: "user_message", text: "Read probe.txt" }],
      [1100, { type: "agent_thought_chunk", text: "Read " }],
      [1150, { type: "agent_thought_chunk", text: "the file" }],
      [
        1200,
        {
          type: "tool_call",
          toolCallId: "t1",
          title: "Read file",
          rawInput: { path: "probe.txt" },
        },
      ],
      [
        1400,
        {
          type: "tool_call_update",
          toolCallId: "t1",
          status: "completed",
          rawOutput: { text: "hello" },
        },
      ],
      [1500, { type: "agent_message_chunk", text: "hel" }],
      [1600, { type: "agent_message_chunk", text: "lo" }],
      [1700, { type: "turn_end", stopReason: "end_turn" }],
      [9000, { type: "state_changed", state: "stopped" }],
    ]);
    const before = JSON.stringify(source);
    const result = buildAgentSessionTimeline(source);
    expect(result.spans).toHaveLength(3);
    expect(result.spans[0]).toMatchObject({
      category: "step",
      startMs: 0,
      endMs: 700,
      finishReason: "end_turn",
    });
    expect(result.spans.find((span) => span.category === "tool")).toMatchObject(
      { startMs: 200, endMs: 400, status: "ok", parentId: result.spans[0]?.id },
    );
    expect(result.messages.at(-1)).toEqual({
      role: "assistant",
      content: "hello",
    });
    expect(JSON.stringify(result.messages)).toContain("probe.txt");
    expect(
      result.spans.every(
        (span) => span.inputTokens === undefined && span.modelId === undefined,
      ),
    ).toBe(true);
    expect(JSON.stringify(source)).toBe(before);
    expect(buildAgentSessionView(source)).toEqual(
      source.reduce(applyAgentEvent, emptyAgentView()),
    );
  });

  it("projects a long streamed turn with many tools without quadratic history copying", () => {
    const entries: Array<[number, AgentTraceEventBody]> = [
      [0, { type: "user_message", text: "long task" }],
    ];
    for (let index = 0; index < 16000; index++) {
      entries.push([index + 1, { type: "agent_message_chunk", text: "x" }]);
      if (index % 100 === 0) {
        entries.push([
          index + 1,
          { type: "agent_thought_chunk", text: "checking" },
        ]);
        entries.push([
          index + 1,
          { type: "tool_call", toolCallId: `t${index}`, title: "Read" },
        ]);
        entries.push([
          index + 2,
          {
            type: "tool_call_update",
            toolCallId: `t${index}`,
            status: "completed",
            text: "ok",
          },
        ]);
      }
    }
    entries.push([16002, { type: "turn_end", stopReason: "end_turn" }]);
    const source = events(entries);
    const start = performance.now();
    const result = buildAgentSessionTimeline(source);
    // Deliberately generous: this should take milliseconds, not seconds per render.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(
      result.spans.filter((span) => span.category === "tool"),
    ).toHaveLength(160);
    expect(
      result.spans.filter((span) => span.name === "Reasoning"),
    ).toHaveLength(160);
    expect(result.spans[0]).toMatchObject({
      endMs: 16002,
      finishReason: "end_turn",
    });
    expect(
      result.messages
        .filter(
          (message) =>
            message.role === "assistant" && typeof message.content === "string",
        )
        .map((message) => message.content)
        .join(""),
    ).toBe("x".repeat(16000));
  });

  it("keeps turns separate and exposes failures, approvals and cancellations", () => {
    const result = buildAgentSessionTimeline(
      events([
        [100, { type: "user_message", text: "first" }],
        [200, { type: "tool_call", toolCallId: "t", title: "Write file" }],
        [
          300,
          {
            type: "permission_request",
            toolCallId: "t",
            requestId: "p",
            options: [],
          },
        ],
        [
          400,
          {
            type: "permission_resolved",
            requestId: "p",
            outcome: { outcome: "cancelled" },
          },
        ],
        [
          500,
          {
            type: "tool_call_update",
            toolCallId: "t",
            status: "failed",
            text: "Denied",
          },
        ],
        [600, { type: "turn_end", stopReason: "cancelled" }],
        [2000, { type: "user_message", text: "second" }],
        [2200, { type: "error", message: "Disconnected" }],
      ]),
    );
    const roots = result.spans.filter((span) => !span.parentId);
    expect(roots).toHaveLength(2);
    expect(roots[0]).toMatchObject({
      endMs: 500,
      finishReason: "cancelled",
      promptIndex: 0,
    });
    expect(roots[1]).toMatchObject({
      startMs: 1900,
      endMs: 2100,
      status: "error",
      promptIndex: 1,
    });
    expect(result.spans.find((span) => span.category === "tool")?.status).toBe(
      "error",
    );
    expect(
      result.spans.some((span) => span.name === "Permission resolved"),
    ).toBe(true);
    expect(result.spans.some((span) => span.name === "Disconnected")).toBe(
      true,
    );
  });

  it("has no invented prompt before a user message, and keeps a streaming turn open", () => {
    expect(
      buildAgentSessionTimeline(
        events([[0, { type: "state_changed", state: "running" }]]),
      ).spans,
    ).toEqual([]);
    const result = buildAgentSessionTimeline(
      events([
        [100, { type: "user_message", text: "run" }],
        [200, { type: "tool_call", toolCallId: "t", title: "Shell" }],
        [500, { type: "agent_thought_chunk", text: "Waiting" }],
      ]),
    );
    expect(result.spans[0]?.finishReason).toBeUndefined();
    expect(result.spans.find((span) => span.category === "tool")).toMatchObject(
      { endMs: 400 },
    );
    expect(
      result.spans.find((span) => span.category === "tool")?.status,
    ).toBeUndefined();
  });
});
