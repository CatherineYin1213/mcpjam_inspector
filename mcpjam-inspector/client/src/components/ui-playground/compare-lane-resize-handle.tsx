import { useRef } from "react";
import { ResizableGrip } from "@/components/ui/resizable";

const KEYBOARD_STEP = 24;

/** The grip in the gap between two compare panes. */
export function CompareLaneResizeHandle({
  leftLabel,
  rightLabel,
  offset,
  gap,
  leftWidth,
  minLeftWidth,
  maxLeftWidth,
  onResize,
  onReset,
}: {
  leftLabel: string;
  rightLabel: string;
  /** Distance from the row's start to this gap. */
  offset: number;
  gap: number;
  /** The width of the pane on the handle's left. */
  leftWidth: number;
  minLeftWidth: number;
  maxLeftWidth: number;
  /** Asks for a new width of the left pane; the row keeps it in bounds. */
  onResize: (leftWidth: number) => void;
  onReset: () => void;
}) {
  const drag = useRef<{ x: number; leftWidth: number } | null>(null);
  const endDrag = () => {
    drag.current = null;
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${leftLabel} and ${rightLabel}`}
      aria-valuemin={Math.round(minLeftWidth)}
      aria-valuemax={Math.round(maxLeftWidth)}
      aria-valuenow={Math.round(leftWidth)}
      title="Drag to resize. Double-click for equal widths."
      tabIndex={0}
      data-slot="compare-lane-resize-handle"
      className="group absolute inset-y-0 z-10 flex cursor-col-resize touch-none items-center justify-center outline-hidden"
      style={{ left: offset, width: gap }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Keep the drag from selecting transcript text.
        event.preventDefault();
        // Capture also holds the drag over an app's iframe.
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, leftWidth };
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        onResize(drag.current.leftWidth + event.clientX - drag.current.x);
      }}
      onPointerUp={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onResize(
          leftWidth +
            (event.key === "ArrowLeft" ? -KEYBOARD_STEP : KEYBOARD_STEP),
        );
      }}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border group-focus-visible:bg-ring"
      />
      <ResizableGrip />
    </div>
  );
}
