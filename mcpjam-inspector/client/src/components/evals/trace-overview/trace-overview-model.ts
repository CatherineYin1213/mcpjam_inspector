/**
 * A narrow pane's trace, folded into a short list: one summary per prompt,
 * then its tool calls in order, with back-to-back calls of one tool on one
 * row. Each call keeps where it fell in its prompt, so the order and timing
 * survive; the full trace stays in the replay view.
 */
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { TraceEnvelope } from "../trace-viewer-adapter";
import { replayPrompts } from "../trace-replay/prompt-replay";

export type OverviewCall = {
  /** Where the call starts and how long it runs, as fractions of its prompt. */
  start: number;
  width: number;
  failed: boolean;
};

export type OverviewRow = {
  key: string;
  name: string;
  calls: OverviewCall[];
  failedCount: number;
  durationMs: number;
};

export type OverviewPrompt = {
  promptIndex: number;
  /** Counts from 1, oldest first. */
  number: number;
  text: string | undefined;
  durationMs: number;
  callCount: number;
  failedCount: number;
  rows: OverviewRow[];
};

function isCall(span: EvalTraceSpan): boolean {
  return span.category === "tool" || span.category === "error";
}

function isFailed(span: EvalTraceSpan): boolean {
  return span.category === "error" || span.status === "error";
}

function callName(span: EvalTraceSpan): string {
  return (span.toolName ?? span.name).trim() || "tool";
}

/** The trace's prompts, oldest first. */
export function traceOverview(trace: TraceEnvelope): OverviewPrompt[] {
  const spans = trace.spans ?? [];
  return replayPrompts(trace)
    .reverse()
    .map(({ promptIndex, number, text }) => {
      const own = spans.filter((span) => (span.promptIndex ?? 0) === promptIndex);
      const origin = Math.min(...own.map((span) => span.startMs));
      const durationMs = Math.max(...own.map((span) => span.endMs)) - origin;
      const fraction = (ms: number) => (durationMs > 0 ? ms / durationMs : 0);
      const calls = own.filter(isCall).sort((a, b) => a.startMs - b.startMs);
      const rows: OverviewRow[] = [];
      for (const span of calls) {
        const name = callName(span);
        const call = {
          start: fraction(span.startMs - origin),
          width: fraction(span.endMs - span.startMs),
          failed: isFailed(span),
        };
        const last = rows.at(-1);
        const row =
          last?.name === name
            ? last
            : { key: span.id, name, calls: [], failedCount: 0, durationMs: 0 };
        if (row !== last) rows.push(row);
        row.calls.push(call);
        row.failedCount += call.failed ? 1 : 0;
        row.durationMs += span.endMs - span.startMs;
      }
      return {
        promptIndex,
        number,
        text,
        durationMs,
        callCount: calls.length,
        failedCount: rows.reduce((sum, row) => sum + row.failedCount, 0),
        rows,
      };
    });
}

/** "11 tool calls · 2 failed", "1 tool call", "No tool calls". */
export function overviewSummary(prompt: OverviewPrompt): string {
  if (prompt.callCount === 0) return "No tool calls";
  const calls = `${prompt.callCount} tool call${prompt.callCount === 1 ? "" : "s"}`;
  return prompt.failedCount ? `${calls} · ${prompt.failedCount} failed` : calls;
}
