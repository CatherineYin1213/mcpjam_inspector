/**
 * Pure helpers for trace replay: where the playhead stops, what each bar
 * looks like at the playhead, and what the run had done by then.
 */
import type { EvalTraceSpan } from "@/shared/eval-trace";

export type ReplayBarState = "done" | "running" | "future";

export const REPLAY_SPEEDS = [0.5, 1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
/** Fast enough to get through a long run, slow enough to follow each step. */
export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 2;

export function replayBarState(
  startMs: number,
  endMs: number,
  playheadMs: number,
): ReplayBarState {
  if (endMs <= playheadMs) return "done";
  if (startMs > playheadMs) return "future";
  return "running";
}

/** The start, every span start inside the run and the end, sorted, once each. */
export function replayStops(spans: EvalTraceSpan[], durationMs: number): number[] {
  const stops = new Set<number>([0, durationMs]);
  for (const span of spans) {
    if (span.startMs > 0 && span.startMs < durationMs) stops.add(span.startMs);
  }
  return [...stops].sort((a, b) => a - b);
}

export function nextReplayStop(stops: number[], playheadMs: number): number {
  return stops.find((stop) => stop > playheadMs) ?? stops[stops.length - 1] ?? 0;
}

export function previousReplayStop(stops: number[], playheadMs: number): number {
  return [...stops].reverse().find((stop) => stop < playheadMs) ?? stops[0] ?? 0;
}

export type ReplayStats = {
  /** Tool calls that started by the playhead. */
  toolCalls: number;
  /** What the run is doing at the playhead, in words. */
  activity: string;
  /** Events (span starts) the playhead has reached, and how many there are. */
  event: number;
  eventCount: number;
};

function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Tools first: a local agent's turn is one long model span that contains its
 * tool calls, so the tools say more about what is happening.
 */
function activityLabel(
  runningTools: string[],
  runningModels: Array<string | undefined>,
  finished: boolean,
): string {
  if (finished) return "Run finished";
  if (runningTools.length > 0) return `Calling ${listNames(runningTools)}`;
  const model = runningModels.find((id) => id !== undefined);
  if (model) return `${model} responding`;
  if (runningModels.length > 0) return "Agent working";
  return "Waiting for the next step";
}

export function replayStats(
  spans: EvalTraceSpan[],
  playheadMs: number,
  durationMs: number,
): ReplayStats {
  let toolCalls = 0;
  const runningTools: string[] = [];
  const runningModels: Array<string | undefined> = [];
  const eventTimes = new Set<number>();
  for (const span of spans) {
    // A step span only contains its model and tool calls.
    if (span.category === "step") continue;
    eventTimes.add(span.startMs);
    const state = replayBarState(span.startMs, span.endMs, playheadMs);
    if (span.category === "tool" && state !== "future") toolCalls += 1;
    if (state !== "running") continue;
    if (span.category === "tool") runningTools.push(span.toolName ?? span.name);
    else if (span.category === "llm") runningModels.push(span.modelId);
  }
  const reached = [...eventTimes].filter((time) => time <= playheadMs).length;
  return {
    toolCalls,
    activity: activityLabel(runningTools, runningModels, playheadMs >= durationMs),
    event: reached,
    eventCount: eventTimes.size,
  };
}

/** The row that started last at or before the playhead; the later row wins a tie. */
export function currentReplayRowKey(
  rows: ReadonlyArray<{ key: string; startMs: number }>,
  playheadMs: number,
): string | undefined {
  let current: { key: string; startMs: number } | undefined;
  for (const row of rows) {
    if (row.startMs > playheadMs) continue;
    if (!current || row.startMs >= current.startMs) current = row;
  }
  return current?.key;
}

export function formatReplayTime(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

export function replayCallsLabel(toolCalls: number): string {
  return `${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}`;
}
