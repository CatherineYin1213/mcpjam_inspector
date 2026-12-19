import { type ReactNode, useCallback, useId, useState } from "react";
import {
  Circle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleStop,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@mcpjam/design-system/tabs";
import { cn } from "@mcpjam/design-system/cn";
import type {
  MultiModelCardStatus,
  MultiModelCardSummary,
} from "@/components/chat-v2/model-compare-card-header";
import type { PlaygroundClientResolution } from "@/lib/playground-client-columns";
import { resolveHostLogoByName } from "@/lib/host-logo";
import { getScenarioHostLogo } from "@/lib/scenario-client-style";
import { CompareLaneRow } from "./compare-lane-row";
import { ComparePaneCloseProvider } from "./compare-pane-close";
import {
  SortableLaneSlot,
  SortableLanes,
  type SortableLaneProps,
} from "./compare-pane-drag";

// After card and transcript padding, leave about 300px for the conversation.
const MIN_LANE_WIDTH = 344;
// Fit three clients beside the tools panel in a standard desktop window.
const THREE_COLUMN_MIN_LANE_WIDTH = 272;
const GRID_GAP = 16;
// How narrow a drag may make one pane. Lower than the widths above, which decide
// when equal panes become tabs, so there is room to drag in a laptop window.
const MIN_DRAGGED_LANE_WIDTH = 240;

type LaneStatus = MultiModelCardStatus | "loading" | "unavailable";

const laneStatus = {
  idle: { label: "Idle", icon: Circle, color: "text-muted-foreground" },
  ready: { label: "Complete", icon: CircleCheck, color: "text-success" },
  running: {
    label: "Running",
    icon: LoaderCircle,
    color: "text-pending motion-safe:animate-spin",
  },
  error: { label: "Failed", icon: CircleAlert, color: "text-destructive" },
  cancelled: { label: "Stopped", icon: CircleStop, color: "text-warning" },
  loading: {
    label: "Loading",
    icon: LoaderCircle,
    color: "text-pending motion-safe:animate-spin",
  },
  unavailable: { label: "Unavailable", icon: CircleHelp, color: "text-warning" },
} satisfies Record<
  LaneStatus,
  { label: string; icon: LucideIcon; color: string }
>;

// Radix derives DOM IDs from tab values; model aliases can contain spaces.
const tabValue = (laneId: string) => laneId.replace(/[%\s]/g, encodeURIComponent);

type CompareLane = {
  id: string;
  label: string;
  logoSrc?: string | null;
  status?: LaneStatus;
};

export function clientCompareLane(
  resolution: PlaygroundClientResolution,
  summaries: Record<string, MultiModelCardSummary>,
  theme: "light" | "dark",
): CompareLane {
  const ready = resolution.status === "ready";
  const client = ready ? resolution.column : resolution;
  const config = ready ? resolution.column.hostSnapshot : resolution.hostConfig;
  return {
    id: `host:${client.compareId}`,
    label: client.compareLabel,
    logoSrc: config
      ? getScenarioHostLogo(config.hostStyle, config.chatUiOverride, theme)
      : resolveHostLogoByName(client.compareLabel, theme),
    status: ready
      ? summaries[client.compareId]?.status
      : resolution.status === "loading"
        ? "loading"
        : "unavailable",
  };
}

type RenderPanel = (
  laneId: string,
  render: (active: boolean) => ReactNode,
) => ReactNode;

export function PlaygroundCompareLayout({
  lanes,
  selectedLaneId,
  onSelectLane,
  onCloseLane,
  onReorderLanes,
  showSelection = true,
  solo = false,
  gridTestId,
  emptyState,
  children,
}: {
  lanes: readonly CompareLane[];
  selectedLaneId: string | null;
  onSelectLane: (lane: string) => void;
  /** Takes a lane out of the comparison; absent when lanes can't be closed. */
  onCloseLane?: (lane: string) => void;
  /** Saves a dragged lane order; absent when lanes can't be reordered. */
  onReorderLanes?: (laneIds: string[]) => void;
  /** False when the selected lane no longer picks who gets the next message. */
  showSelection?: boolean;
  /** Shows the selected lane alone, full width; the others stay mounted. */
  solo?: boolean;
  gridTestId: string;
  emptyState?: ReactNode;
  children: (renderPanel: RenderPanel) => ReactNode;
}) {
  const statusId = useId();
  const [width, setWidth] = useState(0);

  const gridRef = useCallback((grid: HTMLDivElement | null) => {
    if (!grid) return;
    const measure = () => {
      const availableWidth = grid.clientWidth;
      if (availableWidth > 0) setWidth(availableWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  const columns = Math.min(lanes.length, 3);
  const minLaneWidth =
    columns === 3 ? THREE_COLUMN_MIN_LANE_WIDTH : MIN_LANE_WIDTH;
  const tabbed =
    solo ||
    (columns > 1 &&
      width > 0 &&
      width < columns * minLaneWidth + (columns - 1) * GRID_GAP);
  // Solo picks its lane from outside, so it draws no tab row of its own.
  const showsTabs = tabbed && !solo;
  const activeLaneId =
    lanes.find((lane) => lane.id === selectedLaneId)?.id ?? lanes[0]?.id ?? "";

  if (lanes.length === 0 && emptyState) {
    return (
      <div role="status" className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {emptyState}
      </div>
    );
  }

  // Narrow panes become tabs, and tabs are not dragged. The sortable wrappers
  // stay either way, so switching layouts never remounts a pane.
  const sortable = onReorderLanes ?? null;
  const laneRow = (
    <CompareLaneRow
      lanes={lanes}
      columns={tabbed ? 1 : columns}
      width={width}
      gap={GRID_GAP}
      minLaneWidth={MIN_DRAGGED_LANE_WIDTH}
      rowRef={gridRef}
      testId={gridTestId}
    >
      {children((laneId, render) => {
        const active = !tabbed || laneId === activeLaneId;
        // A hidden card still owns its stream, transcript and widget state.
        const slot = (drag?: SortableLaneProps) => (
          <TabsContent
            key={laneId}
            ref={drag?.ref}
            style={drag?.style}
            data-compare-pane-slot=""
            value={tabValue(laneId)}
            forceMount
            hidden={!active}
            onPointerDownCapture={() => onSelectLane(laneId)}
            onFocusCapture={() => onSelectLane(laneId)}
            {...(!showsTabs && {
              role: undefined,
              "aria-labelledby": undefined,
              tabIndex: 0,
            })}
            className={cn(
              "min-h-0 min-w-0 rounded-2xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              !tabbed &&
                showSelection &&
                columns > 1 &&
                laneId === activeLaneId &&
                "ring-1 ring-inset ring-ring",
            )}
          >
            <ComparePaneCloseProvider
              // The last pane stays: an empty comparison has nothing to show.
              onClose={
                onCloseLane && lanes.length > 1
                  ? () => onCloseLane(laneId)
                  : null
              }
            >
              {render(active)}
            </ComparePaneCloseProvider>
          </TabsContent>
        );
        return sortable ? (
          <SortableLaneSlot key={laneId} id={laneId} disabled={tabbed}>
            {slot}
          </SortableLaneSlot>
        ) : (
          slot()
        );
      })}
    </CompareLaneRow>
  );

  return (
    <Tabs
      value={tabValue(activeLaneId)}
      onValueChange={(value) => onSelectLane(decodeURIComponent(value))}
      className="min-h-64 min-w-0 flex-1 overflow-hidden px-4 py-4"
    >
      {showsTabs && (
        <TabsList
          aria-label="Clients"
          className="w-full shrink-0 justify-start gap-1 overflow-x-auto border border-border"
        >
          {lanes.map((lane) => {
            const {
              label,
              icon: StatusIcon,
              color,
            } = laneStatus[lane.status ?? "idle"];
            const value = tabValue(lane.id);
            const descriptionId = `${statusId}-${value}`;
            return (
              <TabsTrigger
                key={lane.id}
                value={value}
                title={lane.label}
                aria-label={lane.label}
                aria-describedby={descriptionId}
                className="min-w-0 justify-start gap-1 px-1 text-xs"
              >
                <span className="relative inline-flex size-5 shrink-0 items-center">
                  {lane.logoSrc && (
                    <img
                      src={lane.logoSrc}
                      alt=""
                      className="size-4 object-contain"
                    />
                  )}
                  <StatusIcon
                    aria-hidden
                    className={cn(
                      "size-3",
                      lane.logoSrc &&
                        "absolute -right-0.5 bottom-0 rounded-full bg-muted",
                      color,
                    )}
                  />
                </span>
                <span className="min-w-0 truncate">{lane.label}</span>
                <span id={descriptionId} className="sr-only">
                  {label}
                </span>
              </TabsTrigger>
            );
          })}
        </TabsList>
      )}
      {sortable ? (
        <SortableLanes
          laneIds={lanes.map((lane) => lane.id)}
          onReorder={sortable}
        >
          {laneRow}
        </SortableLanes>
      ) : (
        laneRow
      )}
    </Tabs>
  );
}
