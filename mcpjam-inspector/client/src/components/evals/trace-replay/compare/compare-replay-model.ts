/**
 * Pure helpers for replaying several agents' traces on one clock: which prompt
 * each agent is replaying, when that prompt started, and what a card shows.
 */
import type { EvalTraceSpan } from "@/shared/eval-trace";
import type { TraceRevealSelection, TraceTimelineProps } from "../../trace-timeline";
import { replayStops } from "../replay-model";

/** What a compare pane reports about its run. */
export type ReportedTrace = {
  spans: EvalTraceSpan[];
  messages: NonNullable<TraceTimelineProps["transcriptMessages"]>;
  projectedMessages?: boolean;
  /** Wall-clock time of the trace's zero. */
  traceStartedAtMs: number | null;
  promptLayout?: TraceTimelineProps["promptLayout"];
  onReveal?: (selection: TraceRevealSelection) => void;
};

/** One prompt the agents were sent, named by the agent that ran the most of them. */
export type ComparePrompt = {
  /** Counts from 1, oldest first. */
  number: number;
  text: string | undefined;
  /** How many newer prompts have the same text (every newer prompt when there is no text). */
  newerMatches: number;
};

/** One agent's run of one prompt, counted from when the prompt was sent. */
export type LanePromptTrace = {
  spans: EvalTraceSpan[];
  durationMs: number;
  startedAtMs: number | null;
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

function promptText(trace: ReportedTrace, promptIndex: number): string | undefined {
  const content = trace.messages.filter((message) => message.role === "user")[promptIndex]?.content;
  if (typeof content === "string") return content.trim() || undefined;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((part: unknown) => (isTextPart(part) ? [part.text] : []))
    .join("\n")
    .trim();
  return text || undefined;
}

/** The trace's prompts with recorded spans, newest first. */
function recordedPrompts(trace: ReportedTrace): { index: number; text: string | undefined }[] {
  const indices = new Set(trace.spans.map((span) => span.promptIndex ?? 0));
  return [...indices]
    .sort((a, b) => b - a)
    .map((index) => ({ index, text: promptText(trace, index) }));
}

export function comparePrompts(traces: readonly ReportedTrace[]): ComparePrompt[] {
  let prompts: ReturnType<typeof recordedPrompts> = [];
  for (const trace of traces) {
    const recorded = recordedPrompts(trace);
    if (recorded.length > prompts.length) prompts = recorded;
  }
  return prompts.map(({ text }, position) => ({
    number: prompts.length - position,
    text,
    newerMatches:
      text === undefined
        ? position
        : prompts.slice(0, position).filter((newer) => newer.text === text).length,
  }));
}

/** Null when this agent did not run the prompt. */
export function lanePromptTrace(trace: ReportedTrace, prompt: ComparePrompt): LanePromptTrace | null {
  const recorded = recordedPrompts(trace);
  const matches =
    prompt.text === undefined ? recorded : recorded.filter(({ text }) => text === prompt.text);
  const match = matches[prompt.newerMatches];
  if (!match) return null;
  const spans = trace.spans.filter((span) => (span.promptIndex ?? 0) === match.index);
  const origin = Math.min(...spans.map((span) => span.startMs));
  return {
    spans: spans.map((span) => ({
      ...span,
      startMs: span.startMs - origin,
      endMs: Math.max(span.startMs, span.endMs) - origin,
    })),
    durationMs: Math.max(1, ...spans.map((span) => span.endMs - origin)),
    startedAtMs: trace.traceStartedAtMs === null ? null : trace.traceStartedAtMs + origin,
  };
}

/** Where stepping pauses: every agent's events and finish. */
export function compareStops(lanes: readonly Pick<LanePromptTrace, "spans" | "durationMs">[]): number[] {
  const stops = new Set(lanes.flatMap((lane) => replayStops(lane.spans, lane.durationMs)));
  return [...stops].sort((a, b) => a - b);
}

export type CardRow = {
  key: string;
  label: string;
  /** The label in full, for a tooltip. */
  title: string;
  barClassName: string;
  startMs: number;
  endMs: number;
};

const BAR_CLASS: Record<EvalTraceSpan["category"], string> = {
  llm: "trace-waterfall-bar-llm",
  tool: "trace-waterfall-bar-tool",
  error: "trace-waterfall-bar-error",
  step: "trace-waterfall-bar-step",
  connection: "trace-waterfall-bar-step",
  discovery: "trace-waterfall-bar-step",
};

/** Framework routing calls: too short to be a reply, and no tokens recorded. */
function isRoutingCall(span: EvalTraceSpan): boolean {
  return (
    span.category === "llm" &&
    span.endMs - span.startMs < 50 &&
    span.inputTokens === undefined &&
    span.outputTokens === undefined &&
    span.totalTokens === undefined
  );
}

/** How agents spell an MCP tool's server and name; the group is the tool. */
const MCP_TOOL_NAMES = [
  // mcp__Excalidraw_App__create_view
  /^mcp__.+?__(.+)$/,
  // Excalidraw--App--create_view
  /^\S+--([\w.]+)$/,
  // Excalidraw_App-create_view; a plain name such as web-search stays whole.
  /^(?=.*[A-Z_])[\w-]+-(\w+)$/,
  // Excalidraw_App: create_view
  /^[\w-]+: (\w+)$/,
];

/** The part of a tool's name that every agent shares, for narrow rows. */
export function shortToolName(name: string): string {
  for (const pattern of MCP_TOOL_NAMES) {
    const tool = pattern.exec(name)?.[1];
    if (tool) return tool;
  }
  return name;
}

/** A card's rows in time order; a run's containing span comes before what it contains. */
export function cardRows(spans: readonly EvalTraceSpan[]): CardRow[] {
  return spans
    .filter((span) => span.category !== "step" && !isRoutingCall(span))
    .sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs)
    .map((span) => {
      const name = span.category === "llm" ? "Agent" : (span.toolName ?? span.name);
      return {
        key: span.id,
        label: shortToolName(name),
        title: name,
        barClassName: span.status === "error" ? BAR_CLASS.error : BAR_CLASS[span.category],
        startMs: span.startMs,
        endMs: span.endMs,
      };
    });
}

const BAR_LEGEND = [
  { label: "Agent", barClassName: BAR_CLASS.llm },
  { label: "Tool call", barClassName: BAR_CLASS.tool },
  { label: "Connect", barClassName: BAR_CLASS.connection },
  { label: "Error", barClassName: BAR_CLASS.error },
];

/** What each bar color on screen means. */
export function barLegend(rows: readonly Pick<CardRow, "barClassName">[]): typeof BAR_LEGEND {
  return BAR_LEGEND.filter((entry) => rows.some((row) => row.barClassName === entry.barClassName));
}

/** The slider keeps its 16px thumb inside the track, so a mark shifts with it. */
function onTrack(percent: number): string {
  return `(${percent}% + ${8 - percent * 0.16}px)`;
}

/**
 * CSS positions for finish marks, in the input's order: `tick` is the true time,
 * `logo` sits above it, or just left of the next logo when the two would overlap.
 */
export function finishMarks(percents: readonly number[]): { tick: string; logo: string }[] {
  const marks = percents.map((percent) => ({ tick: onTrack(percent), logo: onTrack(percent) }));
  const rightToLeft = percents.map((_, index) => index).sort((a, b) => percents[b]! - percents[a]!);
  rightToLeft.slice(1).forEach((index, position) => {
    const next = marks[rightToLeft[position]!]!;
    marks[index]!.logo = `min(${marks[index]!.tick}, ${next.logo} - 16px)`;
  });
  return marks;
}
