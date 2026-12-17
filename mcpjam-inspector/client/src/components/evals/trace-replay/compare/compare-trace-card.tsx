import { Maximize2 } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@mcpjam/design-system/tooltip";
import { cn } from "@/lib/utils";
import { currentReplayRowKey, formatReplayTime, replayBarState } from "../replay-model";
import { ReplayWaterfallBar } from "../replay-waterfall-bar";
import { useCompareLaneId, useCompareReplay, type CompareReplay } from "./compare-replay-context";
import type { CardRow } from "./compare-replay-model";
import { laneProgress } from "./lane-progress";

export function CompareTraceEmpty({ message, testId }: { message: string; testId?: string }) {
  return (
    <div data-testid={testId} className="flex h-full flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
      {message}
    </div>
  );
}

/** Keeps the running step in view; scrolls only its card, never the page. */
function scrollIntoCard(row: HTMLLIElement | null) {
  const card = row?.closest<HTMLElement>("[data-slot=trace-steps]");
  if (!row || !card) return;
  const above = row.offsetTop - card.scrollTop;
  if (above < 0) card.scrollTop = row.offsetTop;
  else if (above + row.offsetHeight > card.clientHeight) {
    card.scrollTop = row.offsetTop + row.offsetHeight - card.clientHeight;
  }
}

/** The step's name sits above its bar, so the bar gets the pane's whole width. */
function StepRow({ row, current, compare }: { row: CardRow; current: boolean; compare: CompareReplay }) {
  const { replay, durationMs } = compare;
  const state = replay.active ? replayBarState(row.startMs, row.endMs, replay.playheadMs) : undefined;
  const length = row.endMs - row.startMs;
  return (
    <li
      ref={current ? scrollIntoCard : undefined}
      data-testid="compare-trace-row"
      data-current={current || undefined}
      className="space-y-1"
    >
      <div className={cn("flex items-baseline gap-2 text-xs", state === "future" && "opacity-50")}>
        <span className={cn("min-w-0 flex-1 truncate", current && "font-semibold")} title={row.title}>
          {row.label}
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{formatReplayTime(length)}</span>
      </div>
      <div data-slot="trace-row" className="relative h-4 rounded-[3px] bg-muted/60">
        <ReplayWaterfallBar
          testId="compare-trace-bar"
          barClassName={row.barClassName}
          leftPercent={(row.startMs / durationMs) * 100}
          widthPercent={(length / durationMs) * 100}
          replayState={state}
          filledFraction={length > 0 ? (replay.playheadMs - row.startMs) / length : 1}
        />
        {replay.active ? (
          <div
            aria-hidden
            data-testid="compare-trace-playhead"
            className="pointer-events-none absolute -inset-y-0.5 z-[2] w-0.5 -translate-x-1/2 bg-primary"
            style={{ left: `${(replay.playheadMs / durationMs) * 100}%` }}
          />
        ) : null}
      </div>
    </li>
  );
}

/** One agent's trace in a compare pane, on the clock all panes share. */
export function CompareTraceCard() {
  const compare = useCompareReplay();
  const laneId = useCompareLaneId();
  const lane = compare?.lanes.find(({ id }) => id === laneId);
  const active = compare?.replay.active ?? false;
  const currentKey =
    active && compare && lane?.run ? currentReplayRowKey(lane.run.rows, compare.replay.playheadMs) : undefined;

  if (!compare || !lane) return null;
  const progress = laneProgress(lane, compare);
  if (!lane.run || !progress) {
    return (
      <CompareTraceEmpty
        message={lane.trace ? `${lane.label} didn't run this prompt.` : "Send a message to record a trace."}
      />
    );
  }

  const open = () => compare.openLane(lane.id);
  return (
    // The button is the keyboard path; the rest of the card is a larger target for it.
    <div data-testid="compare-trace-card" className="flex min-h-0 flex-1 cursor-pointer flex-col gap-3" onClick={open}>
      <div className="flex shrink-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={progress.activity}>{progress.activity}</p>
          <p className="text-xs text-muted-foreground">{progress.calls}</p>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-7 shrink-0"
              aria-label={`Open ${lane.label} trace`}
              onClick={(event) => {
                event.stopPropagation();
                open();
              }}
            >
              <Maximize2 className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent variant="muted" sideOffset={4}>Details</TooltipContent>
        </Tooltip>
      </div>
      <div data-slot="trace-steps" className="relative min-h-0 flex-1 overflow-y-auto border-t border-border/60">
        <ol className="relative space-y-2 py-3">
          {lane.run.rows.map((row) => (
            <StepRow key={row.key} row={row} current={row.key === currentKey} compare={compare} />
          ))}
        </ol>
      </div>
    </div>
  );
}
