import { useCallback, useMemo, useRef, type ComponentProps } from "react";
import { TraceViewer } from "../../trace-viewer";
import type { TraceRevealSelection } from "../../trace-timeline";
import { useCompareLaneId, useCompareReplay, useReportLaneTrace } from "./compare-replay-context";
import type { ReportedTrace } from "./compare-replay-model";
import { CompareTraceCard } from "./compare-trace-card";

type TraceViewerProps = ComponentProps<typeof TraceViewer>;

/**
 * A pane's trace. Beside other panes its timeline becomes a card on the shared
 * replay; alone, or in any other view, it is the ordinary `TraceViewer`.
 */
export function LaneTraceViewer(props: TraceViewerProps) {
  const { trace, traceStartedAtMs = null, timelinePromptLayout, onRevealNavigateToChat } = props;
  const comparing = useCompareReplay() !== null;
  const inLane = useCompareLaneId() !== null;
  const asCard = comparing && inLane && props.forcedViewMode === "timeline";

  const revealRef = useRef(onRevealNavigateToChat);
  revealRef.current = onRevealNavigateToChat;
  const onReveal = useCallback((selection: TraceRevealSelection) => revealRef.current?.(selection), []);

  const reported = useMemo((): ReportedTrace | null => {
    if (!asCard || !trace || Array.isArray(trace) || !("messages" in trace) || !trace.spans?.length) return null;
    return {
      spans: trace.spans,
      messages: trace.messages ?? [],
      projectedMessages: trace.projectedMessages === true,
      traceStartedAtMs,
      promptLayout: timelinePromptLayout,
      onReveal,
    };
  }, [asCard, trace, traceStartedAtMs, timelinePromptLayout, onReveal]);
  useReportLaneTrace(reported);

  if (!asCard) return <TraceViewer {...props} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <CompareTraceCard />
    </div>
  );
}
