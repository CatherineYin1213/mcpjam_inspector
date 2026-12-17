import { describe, expect, it } from "vitest";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import {
  cardRows,
  comparePrompts,
  compareStops,
  finishMarks,
  lanePromptTrace,
  shortToolName,
  type ReportedTrace,
} from "../compare-replay-model";

function span(id: string, category: EvalTraceSpan["category"], startMs: number, endMs: number, promptIndex = 0): EvalTraceSpan {
  return { id, name: id, category, startMs, endMs, promptIndex, ...(category === "tool" ? { toolName: id } : {}) };
}

function trace(spans: EvalTraceSpan[], prompts: string[], startedAtMs: number | null = 1_000_000): ReportedTrace {
  return { spans, messages: prompts.map((content) => ({ role: "user", content })), traceStartedAtMs: startedAtMs };
}

// The session sat idle for 5s before the prompt, as a local agent does while it starts.
const codex = trace(
  [span("step", "step", 5_000, 23_000), span("agent", "llm", 5_000, 23_000), span("read_me", "tool", 8_000, 9_000)],
  ["Draw it"],
);

describe("lanePromptTrace", () => {
  it("counts from the moment the prompt was sent, not from the session's start", () => {
    const [prompt] = comparePrompts([codex]);
    const lane = lanePromptTrace(codex, prompt!);
    expect(lane?.durationMs).toBe(18_000);
    expect(lane?.startedAtMs).toBe(1_005_000);
    expect(lane?.spans.map((item) => [item.id, item.startMs, item.endMs])).toEqual([
      ["step", 0, 18_000],
      ["agent", 0, 18_000],
      ["read_me", 3_000, 4_000],
    ]);
  });

  it("keeps only the chosen prompt's spans", () => {
    const twice = trace(
      [span("a1", "llm", 0, 4_000, 0), span("a2", "llm", 60_000, 63_000, 1)],
      ["First", "Second"],
    );
    const prompts = comparePrompts([twice]);
    expect(prompts.map((prompt) => [prompt.number, prompt.text])).toEqual([[2, "Second"], [1, "First"]]);
    expect(lanePromptTrace(twice, prompts[0]!)?.spans.map((item) => [item.id, item.startMs])).toEqual([["a2", 0]]);
    expect(lanePromptTrace(twice, prompts[1]!)?.durationMs).toBe(4_000);
  });

  it("matches a prompt by its text when an agent joined later", () => {
    const early = trace([span("a1", "llm", 0, 1_000, 0), span("a2", "llm", 2_000, 3_000, 1)], ["First", "Second"]);
    const joined = trace([span("b", "llm", 0, 9_000, 0)], ["Second"]);
    const [latest, first] = comparePrompts([joined, early]);
    expect(lanePromptTrace(joined, latest!)?.durationMs).toBe(9_000);
    expect(lanePromptTrace(joined, first!)).toBeNull();
  });

  it("leaves out an agent that never got the latest prompt", () => {
    const current = trace([span("a1", "llm", 0, 1_000, 0), span("a2", "llm", 2_000, 3_000, 1)], ["First", "Second"]);
    const stopped = trace([span("b", "llm", 0, 9_000, 0)], ["First"]);
    const [latest, first] = comparePrompts([current, stopped]);
    expect(lanePromptTrace(stopped, latest!)).toBeNull();
    expect(lanePromptTrace(stopped, first!)?.durationMs).toBe(9_000);
  });

  it("falls back to position when the prompts have no text", () => {
    const image = trace([span("a", "llm", 0, 1_000, 0)], []);
    const [prompt] = comparePrompts([image]);
    expect(prompt?.text).toBeUndefined();
    expect(lanePromptTrace(image, prompt!)?.durationMs).toBe(1_000);
  });

  it("has no prompts without recorded spans", () => {
    expect(comparePrompts([trace([], ["Draw it"])])).toEqual([]);
  });
});

describe("compareStops", () => {
  it("stops at every agent's events and finish, once each", () => {
    const lanes = [
      { spans: [span("a", "llm", 0, 4_000), span("t", "tool", 1_000, 2_000)], durationMs: 4_000 },
      { spans: [span("b", "llm", 0, 6_000), span("u", "tool", 1_000, 3_000)], durationMs: 6_000 },
    ];
    expect(compareStops(lanes)).toEqual([0, 1_000, 4_000, 6_000]);
  });
});

describe("cardRows", () => {
  it("shows the agent and its tools, and drops step containers and routing calls", () => {
    const rows = cardRows([
      span("step", "step", 0, 18_000),
      span("read_me", "tool", 3_000, 4_000),
      span("agent", "llm", 0, 18_000),
      span("routing", "llm", 10, 20),
      { ...span("create_view", "tool", 13_000, 15_000), status: "error" },
    ]);
    expect(rows.map((row) => [row.label, row.barClassName])).toEqual([
      ["Agent", "trace-waterfall-bar-llm"],
      ["read_me", "trace-waterfall-bar-tool"],
      ["create_view", "trace-waterfall-bar-error"],
    ]);
  });
});

describe("tool names", () => {
  it.each([
    ["mcp__Excalidraw_App__create_view", "create_view"],
    ["Excalidraw--App--create_view", "create_view"],
    ["Excalidraw_App: create_view", "create_view"],
    ["Excalidraw_App-create_view", "create_view"],
    ["web-search", "web-search"],
    ["git commit --amend", "git commit --amend"],
  ])("reads %s the same way for every agent", (name, short) => {
    expect(cardRows([span(name, "tool", 0, 1_000)])[0]).toMatchObject({ label: short, title: name });
    expect(shortToolName(name)).toBe(short);
  });
});

describe("finishMarks", () => {
  it("puts each logo over its own tick, and keeps it clear of the next logo", () => {
    const [first, last] = finishMarks([50, 100]);
    expect(last).toEqual({ tick: "(100% + -8px)", logo: "(100% + -8px)" });
    expect(first).toEqual({ tick: "(50% + 0px)", logo: "min((50% + 0px), (100% + -8px) - 16px)" });
  });
  it("keeps the input's order", () => {
    const [last, first] = finishMarks([100, 50]);
    expect(last!.logo).toBe(last!.tick);
    expect(first!.logo).toContain("- 16px");
  });
});
