import { describe, expect, it } from "vitest";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import {
  currentReplayRowKey,
  formatReplayTime,
  nextReplayStop,
  previousReplayStop,
  replayBarState,
  replayStats,
  replayStops,
} from "../replay-model";

const spans: EvalTraceSpan[] = [
  { id: "llm-1", name: "LLM", category: "llm", startMs: 40, endMs: 1820, inputTokens: 412, outputTokens: 38 },
  { id: "tool-1", name: "get_forecast", category: "tool", startMs: 1820, endMs: 2600, toolName: "get_forecast" },
  { id: "llm-2", name: "LLM", category: "llm", startMs: 2600, endMs: 4100, totalTokens: 629 },
  { id: "tool-2", name: "show_weather_card", category: "tool", startMs: 4100, endMs: 4550, toolName: "show_weather_card" },
];

describe("replayBarState", () => {
  it("is done once the playhead passes the span's end", () => {
    expect(replayBarState(40, 1820, 1820)).toBe("done");
  });

  it("is running while the playhead is inside the span", () => {
    expect(replayBarState(40, 1820, 40)).toBe("running");
    expect(replayBarState(40, 1820, 900)).toBe("running");
  });

  it("is future before the span starts", () => {
    expect(replayBarState(1820, 2600, 1819)).toBe("future");
  });

  it("treats a zero-length span at the playhead as done", () => {
    expect(replayBarState(500, 500, 500)).toBe("done");
  });
});

describe("replayStops", () => {
  it("lists the start, every span start and the end, once each, in order", () => {
    expect(replayStops(spans, 4550)).toEqual([0, 40, 1820, 2600, 4100, 4550]);
  });

  it("drops starts past the end", () => {
    expect(replayStops(spans, 2000)).toEqual([0, 40, 1820, 2000]);
  });
});

describe("nextReplayStop and previousReplayStop", () => {
  const stops = [0, 40, 1820, 2600, 4550];

  it("moves to the next stop after the playhead", () => {
    expect(nextReplayStop(stops, 40)).toBe(1820);
    expect(nextReplayStop(stops, 1000)).toBe(1820);
  });

  it("stays on the last stop at the end", () => {
    expect(nextReplayStop(stops, 4550)).toBe(4550);
  });

  it("moves to the stop before the playhead", () => {
    expect(previousReplayStop(stops, 1820)).toBe(40);
    expect(previousReplayStop(stops, 1000)).toBe(40);
  });

  it("stays on the first stop at the start", () => {
    expect(previousReplayStop(stops, 0)).toBe(0);
  });
});

describe("replayStats", () => {
  const stats = (at: number, list: EvalTraceSpan[] = spans) => replayStats(list, at, 4550);

  it("counts tool calls that have started", () => {
    expect(stats(1000).toolCalls).toBe(0);
    expect(stats(1820).toolCalls).toBe(1);
    expect(stats(4550).toolCalls).toBe(2);
  });

  it("says which tool is being called", () => {
    expect(stats(2000).activity).toBe("Calling get_forecast");
  });

  it("names the model when only a model call is running", () => {
    const named = spans.map((span) => (span.category === "llm" ? { ...span, modelId: "gpt-4.1" } : span));
    expect(stats(900, named).activity).toBe("gpt-4.1 responding");
  });

  it("says the agent is working when the model is unknown", () => {
    expect(stats(900).activity).toBe("Agent working");
  });

  it("prefers the tools over the agent turn that contains them", () => {
    const localAgent: EvalTraceSpan[] = [
      { id: "turn", name: "Agent", category: "llm", startMs: 0, endMs: 4550 },
      { id: "a", name: "search", category: "tool", startMs: 1000, endMs: 2000, toolName: "search" },
      { id: "b", name: "read_file", category: "tool", startMs: 1200, endMs: 2000, toolName: "read_file" },
      { id: "c", name: "list_dir", category: "tool", startMs: 1500, endMs: 2000, toolName: "list_dir" },
    ];
    expect(stats(500, localAgent).activity).toBe("Agent working");
    expect(stats(1100, localAgent).activity).toBe("Calling search");
    expect(stats(1300, localAgent).activity).toBe("Calling search and read_file");
    expect(stats(1600, localAgent).activity).toBe("Calling search, read_file and list_dir");
  });

  it("says so between steps and at the end", () => {
    expect(stats(10).activity).toBe("Waiting for the next step");
    expect(stats(4550).activity).toBe("Run finished");
  });

  it("counts the events the playhead has reached", () => {
    expect(stats(0)).toMatchObject({ event: 0, eventCount: 4 });
    expect(stats(40)).toMatchObject({ event: 1, eventCount: 4 });
    expect(stats(2000)).toMatchObject({ event: 2, eventCount: 4 });
    expect(stats(4550)).toMatchObject({ event: 4, eventCount: 4 });
  });

  it("ignores step spans, which contain their model and tool calls", () => {
    const withStep: EvalTraceSpan[] = [
      { id: "step", name: "Step 1", category: "step", startMs: 0, endMs: 1820, totalTokens: 450 },
      ...spans,
    ];
    expect(stats(1820, withStep)).toEqual({
      toolCalls: 1,
      activity: "Calling get_forecast",
      event: 2,
      eventCount: 4,
    });
  });
});

describe("currentReplayRowKey", () => {
  const rows = [
    { key: "prompt", startMs: 0 },
    { key: "llm-1", startMs: 40 },
    { key: "tool-1", startMs: 1820 },
    { key: "llm-2", startMs: 2600 },
  ];

  it("picks the row that started last at or before the playhead", () => {
    expect(currentReplayRowKey(rows, 2000)).toBe("tool-1");
    expect(currentReplayRowKey(rows, 2600)).toBe("llm-2");
  });

  it("prefers the later row when two start together", () => {
    expect(currentReplayRowKey([{ key: "a", startMs: 0 }, { key: "b", startMs: 0 }], 0)).toBe("b");
  });

  it("is undefined when nothing has started", () => {
    expect(currentReplayRowKey([{ key: "a", startMs: 10 }], 5)).toBeUndefined();
  });
});

describe("formatReplayTime", () => {
  it("shows seconds with two decimals", () => {
    expect(formatReplayTime(2310)).toBe("2.31s");
    expect(formatReplayTime(0)).toBe("0.00s");
  });
});
