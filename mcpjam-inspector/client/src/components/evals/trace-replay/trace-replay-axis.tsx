import type { KeyboardEvent, PointerEvent } from "react";
import { formatReplayTime } from "./replay-model";
import type { TraceReplay } from "./use-trace-replay";

function percentOf(ms: number, axisMaxMs: number): string {
  return `${Math.min(100, (ms / axisMaxMs) * 100)}%`;
}

/**
 * The time axis as the replay scrubber, and the playhead across the waterfall.
 * Both are grid items of the waterfall: column 2 is the bar column, row 1 its
 * sticky header and rows 2 onward its rows, so the playhead lines up with bars.
 */
export function TraceReplayAxis({
  replay,
  axisMaxMs,
  durationMs,
  rowCount,
}: {
  replay: TraceReplay;
  axisMaxMs: number;
  durationMs: number;
  rowCount: number;
}) {
  const left = percentOf(replay.playheadMs, axisMaxMs);

  const seekToPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const fraction = (event.clientX - rect.left) / rect.width;
    replay.seek(Math.round(fraction * axisMaxMs));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const actions: Record<string, () => void> = {
      ArrowLeft: replay.previous,
      ArrowRight: replay.next,
      Home: () => replay.seek(0),
      End: () => replay.seek(durationMs),
      " ": replay.togglePlay,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Replay position"
        aria-valuemin={0}
        aria-valuemax={durationMs}
        aria-valuenow={Math.round(replay.playheadMs)}
        aria-valuetext={formatReplayTime(replay.playheadMs)}
        title="Drag to replay"
        data-testid="trace-replay-axis"
        className="sticky top-0 z-30 cursor-ew-resize touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        style={{ gridColumn: 2, gridRow: 1 }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          replay.pause();
          seekToPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) seekToPointer(event);
        }}
        onKeyDown={onKeyDown}
      >
        {replay.active ? (
          // The time reads in the replay bar; the axis carries only the handle.
          <div className="pointer-events-none absolute inset-y-0" style={{ left }}>
            <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" />
            <div className="absolute bottom-0 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-background bg-primary" />
          </div>
        ) : null}
      </div>
      {replay.active && rowCount > 0 ? (
        <div
          aria-hidden
          data-testid="trace-replay-playhead"
          className="pointer-events-none relative z-[2]"
          style={{ gridColumn: 2, gridRow: `2 / ${rowCount + 2}` }}
        >
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" style={{ left }} />
        </div>
      ) : null}
    </>
  );
}
