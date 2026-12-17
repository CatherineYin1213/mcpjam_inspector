import type { KeyboardEvent } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { Slider } from "@mcpjam/design-system/slider";
import { ReplaySpeedPicker, ReplayTransport } from "../replay-controls";
import { formatReplayTime } from "../replay-model";
import type { CompareReplay } from "./compare-replay-context";
import { useCompareReplay } from "./compare-replay-context";
import { spreadMarkers } from "./compare-replay-model";

/** The slider keeps its 16px thumb inside the track, so a mark shifts with it. */
function onTrack(percent: number): string {
  return `calc(${percent}% + ${8 - percent * 0.16}px)`;
}

function FinishMarkers({ lanes, durationMs }: Pick<CompareReplay, "lanes" | "durationMs">) {
  const finished = lanes.flatMap((lane) =>
    lane.run ? [{ lane, percent: (lane.run.durationMs / durationMs) * 100, ms: lane.run.durationMs }] : [],
  );
  const logoPercents = spreadMarkers(finished.map(({ percent }) => percent), 6);
  return (
    <div className="relative h-5">
      {finished.map(({ lane, percent, ms }, index) => {
        const title = `${lane.label} finished at ${formatReplayTime(ms)}`;
        return (
          <div key={lane.id}>
            {lane.logoSrc ? (
              <img
                src={lane.logoSrc}
                alt={title}
                title={title}
                className="absolute top-0 size-3.5 -translate-x-1/2 object-contain"
                style={{ left: onTrack(logoPercents[index]!) }}
              />
            ) : null}
            <span
              aria-hidden
              className="absolute bottom-0 h-1 w-px bg-muted-foreground"
              style={{ left: onTrack(percent) }}
            />
          </div>
        );
      })}
    </div>
  );
}

function Scrubber({ replay, durationMs, lanes }: Pick<CompareReplay, "replay" | "durationMs" | "lanes">) {
  // Arrows step between events, as in a single trace, before the slider sees them.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") replay.previous();
    else if (event.key === "ArrowRight") replay.next();
    else if (event.key === " ") replay.togglePlay();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="min-w-40 flex-1 pb-1.5" onKeyDownCapture={onKeyDownCapture}>
      <FinishMarkers lanes={lanes} durationMs={durationMs} />
      <Slider
        min={0}
        max={durationMs}
        step={1}
        value={[replay.playheadMs]}
        onValueChange={([ms]) => {
          if (ms !== undefined) replay.seek(ms);
        }}
        thumbProps={{
          "aria-label": "Replay position",
          "aria-valuetext": formatReplayTime(replay.playheadMs),
        }}
      />
    </div>
  );
}

function PromptPicker({ prompts, prompt, selectPrompt }: Pick<CompareReplay, "prompts" | "prompt" | "selectPrompt">) {
  if (prompts.length < 2 || !prompt) return null;
  return (
    <Select value={String(prompt.number)} onValueChange={(value) => selectPrompt(Number(value))}>
      <SelectTrigger size="sm" aria-label="Prompt to replay" className="h-7 w-auto max-w-40 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {prompts.map(({ number, text }) => (
          <SelectItem key={number} value={String(number)} title={text} className="text-xs">
            {number === prompts.length ? `Prompt ${number} (latest)` : `Prompt ${number}`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One play bar for every compare pane. Hidden until an agent has a trace. */
export function CompareReplayBar() {
  const compare = useCompareReplay();
  if (!compare || compare.prompts.length === 0) return null;
  const { replay, durationMs, lanes, running, pauseOnUnmount } = compare;
  return (
    <div
      ref={pauseOnUnmount}
      role="group"
      aria-label="Replay all agents"
      data-testid="compare-replay-bar"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border/60 bg-card px-3 py-1.5 text-xs text-card-foreground"
    >
      <ReplayTransport replay={replay} disabled={running} />
      {running ? (
        <p role="status" className="min-w-0 flex-1 py-2 text-muted-foreground">
          You can replay once every agent finishes.
        </p>
      ) : (
        <>
          <span data-testid="compare-replay-time" className="shrink-0 tabular-nums">
            {formatReplayTime(replay.playheadMs)} / {formatReplayTime(durationMs)}
          </span>
          <Scrubber replay={replay} durationMs={durationMs} lanes={lanes} />
        </>
      )}
      <PromptPicker {...compare} />
      <ReplaySpeedPicker replay={replay} disabled={running} />
    </div>
  );
}
