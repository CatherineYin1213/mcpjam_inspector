import { useEffect, useEffectEvent, type KeyboardEvent } from "react";
import { Button } from "@mcpjam/design-system/button";
import { ReplaySpeedButton, ReplayTransport } from "./replay-controls";
import { formatReplayTime } from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

/**
 * Transport for trace replay: step, play, time, speed. What the run is doing
 * shows in the waterfall, where the playhead's row is selected.
 */
export function TraceReplayBar({
  replay,
  durationMs,
  autoPlay = false,
}: {
  replay: TraceReplay;
  durationMs: number;
  /** Plays from the start as soon as the bar appears. */
  autoPlay?: boolean;
}) {
  const playOnMount = useEffectEvent(() => {
    if (autoPlay) replay.play();
  });
  useEffect(() => playOnMount(), []);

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
      className="flex min-w-0 shrink-0 items-center gap-3 px-1 text-xs"
    >
      <ReplayTransport replay={replay} />
      <span data-testid="trace-replay-time" className="shrink-0 tabular-nums text-foreground">
        {replay.active
          ? `${formatReplayTime(replay.playheadMs)} / ${formatReplayTime(durationMs)}`
          : formatReplayTime(durationMs)}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <ReplaySpeedButton replay={replay} />
        {replay.active ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 border-border/60 px-2 text-xs"
            onClick={replay.exit}
          >
            Exit replay
          </Button>
        ) : null}
      </div>
    </div>
  );
}
