import { describe, expect, it } from "vitest";
import type { TraceEnvelope } from "../../trace-viewer-adapter";
import { promptReplayTrace, replayPrompts } from "../prompt-replay";

const HOUR = 3_600_000;
const trace: TraceEnvelope = {
  traceStartedAtMs: 1_000_000,
  traceEndedAtMs: 1_000_000 + 21 * HOUR + 20_000,
  messages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: "Hello" },
    { role: "user", content: [{ type: "text", text: "draw a dog" }] },
  ],
  spans: [
    { id: "a", name: "LLM", category: "llm", startMs: 0, endMs: 2_000, promptIndex: 0 },
    { id: "b", name: "LLM", category: "llm", startMs: 21 * HOUR, endMs: 21 * HOUR + 20_000, promptIndex: 1 },
    { id: "c", name: "read_me", category: "tool", startMs: 21 * HOUR + 5_000, endMs: 21 * HOUR + 6_000, promptIndex: 1 },
  ],
};

describe("replayPrompts", () => {
  it("lists the prompts with steps, newest first, with their text", () => {
    expect(replayPrompts(trace)).toEqual([
      { promptIndex: 1, number: 2, text: "draw a dog" },
      { promptIndex: 0, number: 1, text: "hi" },
    ]);
  });
});

describe("promptReplayTrace", () => {
  it("keeps one prompt's steps, timed from its start, without the hours before it", () => {
    const replay = promptReplayTrace(trace, 1);
    expect(replay.spans?.map(({ id, startMs, endMs }) => [id, startMs, endMs])).toEqual([
      ["b", 0, 20_000],
      ["c", 5_000, 6_000],
    ]);
    expect(replay.traceStartedAtMs).toBe(1_000_000 + 21 * HOUR);
    expect(replay.traceEndedAtMs).toBe(1_000_000 + 21 * HOUR + 20_000);
    expect(replay.messages).toBe(trace.messages);
  });
});
