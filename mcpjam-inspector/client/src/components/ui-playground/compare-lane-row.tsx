import { useState, type ReactNode, type Ref } from "react";
import { cn } from "@mcpjam/design-system/cn";
import { CompareLaneResizeHandle } from "./compare-lane-resize-handle";
import {
  fitLaneWidths,
  moveLaneEdge,
  sharesFromWidths,
  type LaneShares,
} from "./compare-lane-sizing";

/**
 * The compare panes side by side, with a grip in each gap. It owns the sizes so
 * a drag re-renders this row only and leaves the panes as they are.
 */
export function CompareLaneRow({
  lanes,
  columns,
  width,
  gap,
  minLaneWidth,
  rowRef,
  testId,
  children,
}: {
  lanes: readonly { id: string; label: string }[];
  /** 1 when one lane shows at a time. */
  columns: number;
  /** The row's measured width, 0 before the first measurement. */
  width: number;
  gap: number;
  minLaneWidth: number;
  rowRef: Ref<HTMLDivElement>;
  testId: string;
  children: ReactNode;
}) {
  // Empty until the first drag: lanes start equal.
  const [shares, setShares] = useState<LaneShares>({});
  const laneIds = lanes.map((lane) => lane.id);
  const resizable = columns > 1 && lanes.length === columns && width > 0;
  const widths = resizable
    ? fitLaneWidths(laneIds, shares, width - (columns - 1) * gap, minLaneWidth)
    : [];
  const resized = resizable && laneIds.some((id) => shares[id] !== undefined);

  return (
    <div
      ref={rowRef}
      data-testid={testId}
      className={cn(
        "relative grid min-h-0 min-w-0 flex-1 auto-rows-[minmax(0,1fr)] gap-4",
        columns <= 1
          ? "grid-cols-1"
          : columns === 2
            ? "grid-cols-2"
            : "grid-cols-3",
      )}
      style={
        resized
          ? {
              gridTemplateColumns: widths
                .map((lane) => `minmax(0, ${lane}fr)`)
                .join(" "),
            }
          : undefined
      }
    >
      {children}
      {widths.slice(0, -1).map((_, index) => (
        <CompareLaneResizeHandle
          key={`${laneIds[index]}|${laneIds[index + 1]}`}
          leftLabel={lanes[index].label}
          rightLabel={lanes[index + 1].label}
          offset={
            widths.slice(0, index + 1).reduce((sum, lane) => sum + lane, 0) +
            index * gap
          }
          gap={gap}
          leftWidth={widths[index]}
          maxLeftWidth={widths[index] + widths[index + 1] - minLaneWidth}
          minLeftWidth={minLaneWidth}
          onResize={(leftWidth) =>
            setShares((current) => ({
              ...current,
              ...sharesFromWidths(
                laneIds,
                moveLaneEdge(
                  widths,
                  index,
                  leftWidth - widths[index],
                  minLaneWidth,
                ),
              ),
            }))
          }
          onReset={() => setShares({})}
        />
      ))}
    </div>
  );
}
