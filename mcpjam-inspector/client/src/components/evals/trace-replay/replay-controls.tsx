import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { nextReplaySpeed } from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

/** Previous event, play or pause, next event. */
export function ReplayTransport({ replay }: { replay: TraceReplay }) {
  const playLabel = replay.playing ? "Pause replay" : "Play replay";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Previous event" title="Previous event" onClick={replay.previous}>
        <SkipBack className="size-3.5" aria-hidden />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-7 border-border/60"
        aria-label={playLabel}
        title={replay.playing ? playLabel : "Play, or drag the time axis"}
        onClick={replay.togglePlay}
      >
        {replay.playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Next event" title="Next event" onClick={replay.next}>
        <SkipForward className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
}

/** One button for the speed: each click moves to the next. */
export function ReplaySpeedButton({ replay }: { replay: TraceReplay }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 min-w-10 border-border/60 px-2 text-xs tabular-nums"
      aria-label={`Replay speed ${replay.speed}×`}
      title="Replay speed"
      onClick={() => replay.setSpeed(nextReplaySpeed(replay.speed))}
    >
      {replay.speed}×
    </Button>
  );
}
