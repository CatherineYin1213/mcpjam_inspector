import { describe, expect, it } from "vitest";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import {
  currentReplayRowKey,
  formatReplayTime,
  nextReplayStop,
  previousReplayStop,
  nextReplaySpeed,
  replayBarState,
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
  it("shows minutes and seconds, as a player does", () => {
    expect(formatReplayTime(2310)).toBe("0:02");
    expect(formatReplayTime(0)).toBe("0:00");
    expect(formatReplayTime(65_400)).toBe("1:05");
  });
});

describe("nextReplaySpeed", () => {
  it("goes up a step and back to the slowest after the fastest", () => {
    expect(nextReplaySpeed(0.5)).toBe(1);
    expect(nextReplaySpeed(2)).toBe(4);
    expect(nextReplaySpeed(4)).toBe(0.5);
  });
});
