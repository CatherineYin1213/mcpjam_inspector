import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { ToggleGroup, ToggleGroupItem } from "@mcpjam/design-system/toggle-group";
import { REPLAY_SPEEDS } from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

/** Previous event, play or pause, next event. */
export function ReplayTransport({ replay, disabled }: { replay: TraceReplay; disabled?: boolean }) {
  const playLabel = replay.playing ? "Pause replay" : "Play replay";
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Previous event" title="Previous event" disabled={disabled} onClick={replay.previous}>
        <SkipBack className="size-3.5" aria-hidden />
      </Button>
      <Button type="button" variant="outline" size="icon" className="size-7 border-border/60" aria-label={playLabel} title={playLabel} disabled={disabled} onClick={replay.togglePlay}>
        {replay.playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Next event" title="Next event" disabled={disabled} onClick={replay.next}>
        <SkipForward className="size-3.5" aria-hidden />
      </Button>
    </div>
  );
}

export function ReplaySpeedPicker({ replay, disabled }: { replay: TraceReplay; disabled?: boolean }) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label="Replay speed"
      disabled={disabled}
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
  );
}
