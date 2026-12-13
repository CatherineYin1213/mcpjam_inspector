import type { KeyboardEvent } from "react";
import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { ToggleGroup, ToggleGroupItem } from "@mcpjam/design-system/toggle-group";
import {
  REPLAY_SPEEDS,
  formatReplayTime,
  type ReplayStats,
} from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

function statsLabel(stats: ReplayStats): string {
  const calls = `${stats.toolCalls} tool ${stats.toolCalls === 1 ? "call" : "calls"}`;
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
      <div className="flex shrink-0 items-center gap-0.5">
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Previous event" title="Previous event" onClick={replay.previous}>
          <SkipBack className="size-3.5" aria-hidden />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-7 border-border/60"
          aria-label={replay.playing ? "Pause replay" : "Play replay"}
          title={replay.playing ? "Pause replay" : "Play replay"}
          onClick={replay.togglePlay}
        >
          {replay.playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Next event" title="Next event" onClick={replay.next}>
          <SkipForward className="size-3.5" aria-hidden />
        </Button>
      </div>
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
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Replay speed"
          value={String(replay.speed)}
          onValueChange={(value) => {
            const speed = REPLAY_SPEEDS.find((option) => String(option) === value);
            if (speed !== undefined) replay.setSpeed(speed);
          }}
        >
          {REPLAY_SPEEDS.map((speed) => (
            <ToggleGroupItem key={speed} value={String(speed)} className="h-7 px-2 text-xs tabular-nums">
              {speed}×
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
