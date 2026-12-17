import type { KeyboardEvent } from "react";
import { X } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { ReplaySpeedPicker, ReplayTransport } from "./replay-controls";
import { formatReplayTime, replayCallsLabel, type ReplayStats } from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

function statsLabel(stats: ReplayStats): string {
  const calls = replayCallsLabel(stats.toolCalls);
  if (stats.event === 0) return calls;
  return `Event ${stats.event} of ${stats.eventCount} · ${calls}`;
}

/** Transport for trace replay: step, play, speed and the run's progress so far. */
export function TraceReplayBar({
  replay,
  durationMs,
  stats,
}: {
  replay: TraceReplay;
  durationMs: number;
  stats: ReplayStats;
}) {
  // Arrows step between events anywhere in the bar; buttons keep Space.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") replay.previous();
    else if (event.key === "ArrowRight") replay.next();
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={replay.stopOnUnmount}
      role="group"
      aria-label="Trace replay"
      data-testid="trace-replay-bar"
      onKeyDown={onKeyDown}
      className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-xs"
    >
      <ReplayTransport replay={replay} />
      <span data-testid="trace-replay-time" className="shrink-0 tabular-nums text-foreground">
        {replay.active
          ? `${formatReplayTime(replay.playheadMs)} / ${formatReplayTime(durationMs)}`
          : formatReplayTime(durationMs)}
      </span>
      {replay.active ? (
        <>
          <span data-testid="trace-replay-now" className="min-w-0 truncate text-muted-foreground">
            {stats.activity}
          </span>
          <span data-testid="trace-replay-stats" className="shrink-0 tabular-nums text-muted-foreground">
            {statsLabel(stats)}
          </span>
        </>
      ) : (
        <span className="min-w-0 truncate text-muted-foreground">
          Press play or drag the time axis to replay this run.
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ReplaySpeedPicker replay={replay} />
        {replay.active ? (
          <Button type="button" variant="ghost" size="sm" className="h-7" onClick={replay.exit}>
            <X className="size-3.5" aria-hidden />
            Exit replay
          </Button>
        ) : null}
      </div>
    </div>
  );
}
