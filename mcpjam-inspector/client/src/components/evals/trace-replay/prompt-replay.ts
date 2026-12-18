/**
 * Replay plays one prompt at a time: a session's prompts can be hours apart,
 * and the gap between them is not part of either run.
 */
import type { TraceEnvelope } from "../trace-viewer-adapter";

export type ReplayPrompt = {
  promptIndex: number;
  /** Counts from 1, oldest first. */
  number: number;
  text: string | undefined;
};

function isTextPart(part: unknown): part is { type: "text"; text: string } {
  return (
    typeof part === "object" &&
    part !== null &&
    "type" in part &&
    part.type === "text" &&
    "text" in part &&
    typeof part.text === "string"
  );
}

function promptText(trace: TraceEnvelope, promptIndex: number): string | undefined {
  const content = (trace.messages ?? []).filter((message) => message.role === "user")[promptIndex]?.content;
  if (typeof content === "string") return content.trim() || undefined;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((part: unknown) => (isTextPart(part) ? [part.text] : []))
    .join(" ")
    .trim();
  return text || undefined;
}

/** The prompts with recorded steps, newest first. */
export function replayPrompts(trace: TraceEnvelope): ReplayPrompt[] {
  const indices = [...new Set((trace.spans ?? []).map((span) => span.promptIndex ?? 0))].sort((a, b) => a - b);
  return indices
    .map((promptIndex, position) => ({ promptIndex, number: position + 1, text: promptText(trace, promptIndex) }))
    .reverse();
}

/** One prompt's steps, timed from when it started; its messages stay as they are. */
export function promptReplayTrace(trace: TraceEnvelope, promptIndex: number): TraceEnvelope {
  const spans = (trace.spans ?? []).filter((span) => (span.promptIndex ?? 0) === promptIndex);
  if (spans.length === 0) return { ...trace, spans };
  const origin = Math.min(...spans.map((span) => span.startMs));
  const durationMs = Math.max(...spans.map((span) => span.endMs)) - origin;
  const startedAtMs = trace.traceStartedAtMs === undefined ? undefined : trace.traceStartedAtMs + origin;
  return {
    ...trace,
    spans: spans.map((span) => ({ ...span, startMs: span.startMs - origin, endMs: span.endMs - origin })),
    traceStartedAtMs: startedAtMs,
    traceEndedAtMs: startedAtMs === undefined ? undefined : startedAtMs + durationMs,
  };
}
