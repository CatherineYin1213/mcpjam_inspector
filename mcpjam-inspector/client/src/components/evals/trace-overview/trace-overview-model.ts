/**
 * A narrow pane's trace as a short list: one summary per prompt, then its
 * tool calls in order, one row each. Each call keeps where it fell in its
 * prompt, so the order and timing survive; the full trace stays in the
 * replay view.
 */
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { TraceEnvelope } from "../trace-viewer-adapter";
import { replayPrompts } from "../trace-replay/prompt-replay";

export type OverviewRow = {
  key: string;
  name: string;
  /** Where the call starts and how long it runs, as fractions of its prompt. */
  start: number;
  width: number;
  failed: boolean;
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
      const rows: OverviewRow[] = own
        .filter(isCall)
        .sort((a, b) => a.startMs - b.startMs)
        .map((span) => ({
          key: span.id,
          name: callName(span),
          start: fraction(span.startMs - origin),
          width: fraction(span.endMs - span.startMs),
          failed: isFailed(span),
          durationMs: span.endMs - span.startMs,
        }));
      return {
        promptIndex,
        number,
        text,
        durationMs,
        callCount: rows.length,
        failedCount: rows.filter((row) => row.failed).length,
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
