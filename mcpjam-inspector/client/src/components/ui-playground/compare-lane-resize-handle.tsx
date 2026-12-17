import { useCallback, useRef, useState } from "react";
import { ResizableGrip } from "@/components/ui/resizable";

const KEYBOARD_STEP = 24;

/**
 * Where the grips of the dividers around the Playground sit, measured from the
 * top of this handle, so all of them line up. Null outside a panel group.
 */
function usePanelGroupCenter() {
  const [center, setCenter] = useState<number | null>(null);
  const ref = useCallback((handle: HTMLDivElement | null) => {
    const group = handle?.closest("[data-slot='resizable-panel-group']");
    if (!handle || !group) return;
    const measure = () => {
      const { top, height } = group.getBoundingClientRect();
      const own = handle.getBoundingClientRect();
      // Hidden, or too short to hold the shared line: stay centered.
      const next = top + height / 2 - own.top;
      setCenter(next > 0 && next < own.height ? next : null);
    };
    measure();
    // The handle's height follows the composer, the group's the window.
    const observer = new ResizeObserver(measure);
    observer.observe(handle);
    observer.observe(group);
    return () => observer.disconnect();
  }, []);
  return { ref, center };
}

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
  const { ref, center } = usePanelGroupCenter();
  const endDrag = () => {
    drag.current = null;
  };
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${leftLabel} and ${rightLabel}`}
      aria-valuemin={Math.round(minLeftWidth)}
      aria-valuemax={Math.round(maxLeftWidth)}
      aria-valuenow={Math.round(leftWidth)}
      title="Drag to resize. Double-click for equal widths."
      tabIndex={0}
      data-slot="compare-lane-resize-handle"
      className="group absolute inset-y-0 z-10 cursor-col-resize touch-none outline-hidden"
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
      <div
        className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ top: center ?? "50%" }}
      >
        <ResizableGrip />
      </div>
    </div>
  );
}
