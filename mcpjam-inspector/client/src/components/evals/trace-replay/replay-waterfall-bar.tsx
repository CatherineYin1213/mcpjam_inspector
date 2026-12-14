import { cn } from "@/lib/utils";
import type { ReplayBarState } from "./replay-model";

const BAR_SHAPE = "absolute top-1/2 z-[1] h-4 min-w-0 -translate-y-1/2 rounded-[3px]";
const OUTLINE = "border border-dashed border-muted-foreground/40";
/**
 * Skins size bars through the bar class, so the outline keeps that class and
 * drops only its colour; inline, so no skin rule can put the colour back.
 */
const OUTLINE_STYLE = { background: "none", boxShadow: "none" } as const;

/**
 * One waterfall bar. Without a replay state it is the bar the timeline always
 * drew; in replay a bar that has not started is a dashed outline, and a running
 * one fills its outline up to the playhead.
 */
export function ReplayWaterfallBar({
  testId,
  barClassName,
  leftPercent,
  widthPercent,
  replayState,
  filledFraction = 1,
}: {
  testId: string;
  barClassName: string;
  leftPercent: number;
  widthPercent: number;
  replayState?: ReplayBarState;
  /** How much of a running bar has happened, from 0 to 1. */
  filledFraction?: number;
}) {
  const style = { left: `${leftPercent}%`, width: `max(${widthPercent}%, 3px)` };
  if (replayState === undefined) {
    return (
      <div
        data-testid={testId}
        className={cn(BAR_SHAPE, "transition-[left,width] duration-150", barClassName)}
        style={style}
      />
    );
  }
  const outlined = replayState !== "done";
  const filledPercent = Math.max(0, Math.min(1, filledFraction)) * 100;
  return (
    <div
      data-testid={testId}
      data-replay={replayState}
      className={cn(BAR_SHAPE, barClassName, outlined && OUTLINE)}
      style={outlined ? { ...style, ...OUTLINE_STYLE } : style}
    >
      {replayState === "running" ? (
        // Over the outline's border too, so the fill meets its dashed edge;
        // the bar class gives it the same skin height as the outline.
        <div
          className={cn("absolute -inset-px rounded-[3px] motion-safe:animate-pulse", barClassName)}
          style={{ width: `calc(${filledPercent}% + 2px)` }}
        />
      ) : null}
    </div>
  );
}
