import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { TraceEnvelope } from "../../trace-viewer-adapter";
import { overviewSummary, traceOverview } from "../trace-overview-model";
import { TraceOverviewList } from "../trace-overview-list";

const tool = (id: string, toolName: string, startMs: number, endMs: number, extra: Partial<EvalTraceSpan> = {}): EvalTraceSpan => ({
  id,
  name: toolName,
  toolName,
  category: "tool",
  startMs,
  endMs,
  promptIndex: 1,
  ...extra,
});

const trace: TraceEnvelope = {
  messages: [
    { role: "user", content: "hello" },
    { role: "assistant", content: "Hi" },
    { role: "user", content: "draw a dog" },
  ],
  spans: [
    { id: "p0", name: "LLM", category: "llm", startMs: 0, endMs: 500, promptIndex: 0 },
    { id: "p1", name: "LLM", category: "llm", startMs: 60_000, endMs: 70_000, promptIndex: 1 },
    tool("read", "read_me", 61_000, 61_300),
    tool("v1", "create_view", 62_000, 62_200, { status: "error" }),
    tool("v2", "create_view", 64_000, 64_500),
    tool("search", "search", 66_000, 66_100),
    tool("v3", "create_view", 68_000, 69_000),
  ],
};

describe("traceOverview", () => {
  it("lists prompts oldest first, each timed from its own start", () => {
    const prompts = traceOverview(trace);
    expect(prompts.map((prompt) => [prompt.number, prompt.text, prompt.durationMs])).toEqual([
      [1, "hello", 500],
      [2, "draw a dog", 10_000],
    ]);
    expect(overviewSummary(prompts[0])).toBe("No tool calls");
  });

  it("folds back-to-back calls of one tool into a row and keeps where each fell", () => {
    const [, prompt] = traceOverview(trace);
    expect(prompt.rows.map((row) => [row.name, row.calls.length, row.failedCount, row.durationMs])).toEqual([
      ["read_me", 1, 0, 300],
      ["create_view", 2, 1, 700],
      ["search", 1, 0, 100],
      ["create_view", 1, 0, 1000],
    ]);
    expect(prompt.rows[1].calls).toEqual([
      { start: 0.2, width: 0.02, failed: true },
      { start: 0.4, width: 0.05, failed: false },
    ]);
    expect(overviewSummary(prompt)).toBe("5 tool calls · 1 failed");
  });
});

describe("TraceOverviewList", () => {
  it("shows each prompt's summary and its folded rows", () => {
    render(<TraceOverviewList trace={trace} />);
    const prompt = screen.getByRole("region", { name: "draw a dog" });
    expect(within(prompt).getByTestId("trace-overview-summary")).toHaveTextContent("5 tool calls · 1 failed");
    const rows = within(prompt).getAllByTestId("trace-overview-row");
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent("create_view×21 failed700ms");
    expect(within(rows[1]).getByLabelText("2 calls")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "hello" })).toHaveTextContent("No tool calls");
  });
});
