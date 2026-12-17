import { useMemo } from "react";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import {
  currentReplayRowKey,
  replayBarState,
  replayStats,
  replayStops,
  type ReplayBarState,
  type ReplayStats,
} from "./replay-model";
import { useTraceReplay, type TraceReplay } from "./use-trace-replay";

export type TimelineReplay = {
  replay: TraceReplay;
  stats: ReplayStats;
  /** The row the playhead reached last; undefined while replay is off. */
  followRowKey: string | undefined;
  /** A bar's look at the playhead; undefined while replay is off. */
  barState: (startMs: number, endMs: number) => ReplayBarState | undefined;
  /** How much of a span has happened at the playhead, from 0 to 1. */
  filledFraction: (startMs: number, endMs: number) => number;
};

/**
 * Replay for the trace waterfall. While it is on, the timeline shows the row
 * the playhead reached last as selected, so the detail pane follows the run;
 * leaving replay keeps that row selected.
 */
export function useTimelineReplay<Row extends { key: string }>(
  spans: EvalTraceSpan[] | null | undefined,
  durationMs: number,
  rows: readonly Row[],
  rowStartMs: (row: Row) => number,
  selectRow: (key: string) => void,
  /** A clock the timeline follows in place of its own. */
  sharedReplay?: TraceReplay,
): TimelineReplay {
  const stops = useMemo(() => replayStops(spans ?? [], durationMs), [spans, durationMs]);
  const ownReplay = useTraceReplay(durationMs, stops);
  const replay = sharedReplay ?? ownReplay;
  const { active, playheadMs } = replay;
  const stats = useMemo(
    () => replayStats(spans ?? [], playheadMs, durationMs),
    [spans, playheadMs, durationMs],
  );
  const followRowKey = active
    ? currentReplayRowKey(rows.map((row) => ({ key: row.key, startMs: rowStartMs(row) })), playheadMs)
    : undefined;

  return {
    replay: {
      ...replay,
      exit: () => {
        if (followRowKey) selectRow(followRowKey);
        replay.exit();
      },
    },
    stats,
    followRowKey,
    barState: (startMs, endMs) => (active ? replayBarState(startMs, endMs, playheadMs) : undefined),
    filledFraction: (startMs, endMs) =>
      endMs > startMs ? (playheadMs - startMs) / (endMs - startMs) : 1,
  };
}
