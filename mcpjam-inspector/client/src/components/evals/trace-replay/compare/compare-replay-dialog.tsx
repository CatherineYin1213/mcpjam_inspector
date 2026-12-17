import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@mcpjam/design-system/dialog";
import { buildPromptGroups, collectStepSpanIdsWithChildren, TraceTimeline } from "../../trace-timeline";
import { ReplaySpeedPicker, ReplayTransport } from "../replay-controls";
import { formatReplayTime, replayBarState } from "../replay-model";
import { ReplayWaterfallBar } from "../replay-waterfall-bar";
import { useCompareReplay, type CompareLaneView, type CompareReplay } from "./compare-replay-context";
import { barLegend } from "./compare-replay-model";
import { CompareTraceEmpty } from "./compare-trace-card";
import { laneProgress } from "./lane-progress";

/** One agent's whole run on one line. Picking it shows its steps below. */
function LaneOverviewRow({ lane, selected, compare }: { lane: CompareLaneView; selected: boolean; compare: CompareReplay }) {
  const { replay, durationMs, openLane } = compare;
  return (
    <button
      type="button"
      data-testid="compare-lane-row"
      aria-pressed={selected}
      disabled={!lane.run}
      onClick={() => openLane(lane.id)}
      className={cn(
        "grid min-h-10 items-center border-b border-border/40 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
        selected ? "bg-accent text-accent-foreground" : "hover:bg-muted/40",
      )}
      style={{ gridColumn: "1 / 4", gridTemplateColumns: "subgrid" }}
    >
      <span className="flex min-w-0 items-center gap-2 px-4 text-sm font-semibold">
        {lane.logoSrc ? <img src={lane.logoSrc} alt="" className="size-4.5 shrink-0 object-contain" /> : null}
        <span className="truncate">{lane.label}</span>
      </span>
      <span data-slot="trace-row" className="relative h-4">
        {lane.run?.rows.map((row) => (
          <ReplayWaterfallBar
            key={row.key}
            testId="compare-lane-bar"
            barClassName={row.barClassName}
            leftPercent={(row.startMs / durationMs) * 100}
            widthPercent={((row.endMs - row.startMs) / durationMs) * 100}
            replayState={replay.active ? replayBarState(row.startMs, row.endMs, replay.playheadMs) : undefined}
            filledFraction={(replay.playheadMs - row.startMs) / Math.max(1, row.endMs - row.startMs)}
          />
        ))}
      </span>
      <span className="px-4 text-[11px] tabular-nums text-muted-foreground">
        {lane.run ? formatReplayTime(lane.run.durationMs) : "No run"}
      </span>
    </button>
  );
}

function LaneTimeline({ lane, compare }: { lane: CompareLaneView; compare: CompareReplay }) {
  const { run, trace } = lane;
  const spans = run?.spans;
  const groups = useMemo(() => buildPromptGroups(spans ?? []), [spans]);
  const [promptIds, setPromptIds] = useState(() => new Set(groups.map((group) => group.key)));
  const [stepIds, setStepIds] = useState(() => collectStepSpanIdsWithChildren(groups));
  const { lanes, replay, durationMs, openLane } = compare;
  if (!run || !trace) return <CompareTraceEmpty message={`${lane.label} didn't run this prompt.`} />;

  const rowsAbove = [
    ...lanes.map((other) => (
      <LaneOverviewRow key={other.id} lane={other} selected={other.id === lane.id} compare={compare} />
    )),
    <h3 key="steps" className="border-b border-border/40 bg-background px-4 pb-1.5 pt-3 text-xs font-medium text-muted-foreground" style={{ gridColumn: "1 / 4" }}>
      {lane.label} steps
    </h3>,
  ];
  return (
    <TraceTimeline
      recordedSpans={run.spans}
      transcriptMessages={trace.messages}
      projectedMessages={trace.projectedMessages}
      promptLayout={trace.promptLayout}
      traceStartedAtMs={run.startedAtMs}
      expandedPromptIds={promptIds}
      onExpandedPromptIdsChange={setPromptIds}
      expandedStepIds={stepIds}
      onExpandedStepIdsChange={setStepIds}
      viewportMaxMs={durationMs}
      sharedReplay={{ replay, durationMs }}
      rowsAbove={rowsAbove}
      onRevealInTranscript={(selection) => {
        openLane(null);
        trace.onReveal?.(selection);
      }}
      hideToolbar
      fillContent
      detailPlacement="auto"
      detailOnDemand
    />
  );
}

/** Every agent on one time axis, with the chosen agent's full trace below. */
export default function CompareReplayDialog() {
  const compare = useCompareReplay();
  const lane = compare?.lanes.find(({ id }) => id === compare.openLaneId);
  if (!compare || !lane) return null;
  const { replay, durationMs, running, openLane } = compare;
  const progress = laneProgress(lane, compare);
  return (
    <Dialog open onOpenChange={(open) => !open && openLane(null)}>
      <DialogContent className="flex h-[min(46rem,calc(100dvh-4rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(73rem,calc(100vw-4rem))]">
        <DialogTitle className="shrink-0 border-b border-border/60 px-4 py-3.5 pr-12 text-base">Compare traces</DialogTitle>
        <DialogDescription className="sr-only">
          Every agent's run on one time axis. Choose an agent to see its steps.
        </DialogDescription>
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 text-xs">
          <ReplayTransport replay={replay} disabled={running} />
          <span className="shrink-0 tabular-nums">
            {formatReplayTime(replay.playheadMs)} / {formatReplayTime(durationMs)}
          </span>
          {progress ? (
            <span data-testid="compare-dialog-activity" className="min-w-0 flex-1 truncate text-muted-foreground">
              <span className="font-medium text-foreground">{lane.label}:</span> {progress.activity} · {progress.calls}
            </span>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <ul aria-label="Bar colors" className="flex items-center gap-3 text-muted-foreground">
              {barLegend(compare.lanes.flatMap(({ run }) => run?.rows ?? [])).map(({ label, barClassName }) => (
                <li key={label} className="flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden className={cn("h-2 w-2.5 rounded-sm", barClassName)} />
                  {label}
                </li>
              ))}
            </ul>
            <ReplaySpeedPicker replay={replay} disabled={running} />
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <LaneTimeline key={`${lane.id}:${compare.prompt?.number}`} lane={lane} compare={compare} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
