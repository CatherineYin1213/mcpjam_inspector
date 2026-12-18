import type { KeyboardEvent } from "react";
import { Square } from "lucide-react";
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
}: {
  replay: TraceReplay;
  durationMs: number;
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
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Exit replay"
            title="Exit replay"
            onClick={replay.exit}
          >
            <Square className="size-3" aria-hidden />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
