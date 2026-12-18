/**
 * Search inside one trace. Keeps the spans whose name, tool, server or model,
 * or whose related messages, mention the query, plus each match's ancestors
 * so the tree stays readable. Messages are kept as they are, so the span
 * message indices (and "reveal in chat") still point at the right place.
 */
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { TraceEnvelope } from "./trace-viewer-adapter";

export type TraceSearchResult = {
  envelope: TraceEnvelope;
  /** Spans that mention the query themselves (ancestors kept for context are not counted). */
  matches: number;
};

function spanText(span: EvalTraceSpan, messages: readonly unknown[]): string {
  const own = [span.name, span.toolName, span.serverId, span.modelId].filter(Boolean).join(" ");
  const start = span.messageStartIndex;
  if (start === undefined) return own;
  const related = messages.slice(start, (span.messageEndIndex ?? start) + 1);
  return `${own} ${JSON.stringify(related)}`;
}

export function searchTrace(envelope: TraceEnvelope, query: string): TraceSearchResult {
  const needle = query.trim().toLowerCase();
  const spans = envelope.spans ?? [];
  if (!needle) return { envelope, matches: spans.length };
  const messages = envelope.messages ?? [];
  const byId = new Map(spans.map((span) => [span.id, span]));
  const keep = new Set<string>();
  let matches = 0;
  for (const span of spans) {
    if (!spanText(span, messages).toLowerCase().includes(needle)) continue;
    matches += 1;
    for (let current: EvalTraceSpan | undefined = span; current && !keep.has(current.id); ) {
      keep.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return { envelope: { ...envelope, spans: spans.filter((span) => keep.has(span.id)) }, matches };
}
