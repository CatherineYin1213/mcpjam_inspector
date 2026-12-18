/**
 * Pure helpers for trace replay: where the playhead stops and what each bar
 * looks like at the playhead.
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

/** Minutes and seconds, as a player shows them: 0:12, 1:05. */
export function formatReplayTime(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The speed after this one, back to the slowest after the fastest. */
export function nextReplaySpeed(speed: ReplaySpeed): ReplaySpeed {
  return REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(speed) + 1) % REPLAY_SPEEDS.length]!;
}
