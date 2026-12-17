import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTraceReplay, type TraceReplay } from "../use-trace-replay";
import {
  cardRows,
  comparePrompts,
  compareStops,
  lanePromptTrace,
  type CardRow,
  type ComparePrompt,
  type LanePromptTrace,
  type ReportedTrace,
} from "./compare-replay-model";

/** A compare pane as its layout describes it. */
export type CompareLaneInfo = {
  id: string;
  label: string;
  logoSrc?: string | null;
  status?: string;
};

export type CompareLaneView = CompareLaneInfo & {
  running: boolean;
  trace: ReportedTrace | null;
  /** Null when this agent did not run the prompt being replayed. */
  run: (LanePromptTrace & { rows: CardRow[] }) | null;
};

export type CompareReplay = {
  lanes: CompareLaneView[];
  /** One clock for every lane. */
  replay: TraceReplay;
  /** The slowest agent's run, which every card uses as its time scale. */
  durationMs: number;
  /** Replay waits until every agent has finished. */
  running: boolean;
  prompts: ComparePrompt[];
  prompt: ComparePrompt | undefined;
  selectPrompt: (number: number) => void;
  openLaneId: string | null;
  openLane: (laneId: string | null) => void;
  /** Ref for the play bar: another view pauses replay and keeps the playhead. */
  pauseOnUnmount: (element: HTMLElement | null) => () => void;
};

type ReportTrace = (laneId: string, trace: ReportedTrace | null) => void;

const CompareReplayContext = createContext<CompareReplay | null>(null);
const ReportTraceContext = createContext<ReportTrace | null>(null);
const LaneIdContext = createContext<string | null>(null);

/** The shared replay, or null where traces are not being compared. */
export const useCompareReplay = () => useContext(CompareReplayContext);
/** The compare pane this component renders in. */
export const useCompareLaneId = () => useContext(LaneIdContext);

/** Marks one pane, so anything inside it can report a trace. */
export function CompareLaneSlot({ laneId, children }: { laneId: string; children: ReactNode }) {
  return <LaneIdContext.Provider value={laneId}>{children}</LaneIdContext.Provider>;
}

/** Hands this pane's trace to the shared replay. Pass a memoized trace. */
export function useReportLaneTrace(trace: ReportedTrace | null) {
  const laneId = useCompareLaneId();
  const report = useContext(ReportTraceContext);
  useEffect(() => {
    if (!laneId || !report || !trace) return;
    report(laneId, trace);
    return () => report(laneId, null);
  }, [laneId, report, trace]);
}

/**
 * Replays every compare pane on one clock. Mount it in every view mode and turn
 * it on with `enabled`: adding or removing the provider would remount live panes.
 */
export function CompareReplayProvider({
  lanes,
  enabled,
  children,
}: {
  lanes: readonly CompareLaneInfo[];
  enabled: boolean;
  children: ReactNode;
}) {
  const [traces, setTraces] = useState<ReadonlyMap<string, ReportedTrace>>(new Map());
  const report = useCallback<ReportTrace>((laneId, trace) => {
    setTraces((current) => {
      const next = new Map(current);
      if (trace) next.set(laneId, trace);
      else next.delete(laneId);
      return next;
    });
  }, []);
  const [promptNumber, setPromptNumber] = useState<number | null>(null);
  const [openLaneId, openLane] = useState<string | null>(null);

  const running = lanes.some((lane) => lane.status === "running");
  const prompts = useMemo(
    () => comparePrompts(lanes.flatMap((lane) => traces.get(lane.id) ?? [])),
    [lanes, traces],
  );
  const prompt = prompts.find(({ number }) => number === promptNumber) ?? prompts[0];
  const laneViews = useMemo(
    () =>
      lanes.map((lane): CompareLaneView => {
        const trace = traces.get(lane.id) ?? null;
        const run = trace && prompt ? lanePromptTrace(trace, prompt) : null;
        return {
          ...lane,
          running: lane.status === "running",
          trace,
          run: run && { ...run, rows: cardRows(run.spans) },
        };
      }),
    [lanes, traces, prompt],
  );
  const runs = useMemo(() => laneViews.flatMap((lane) => lane.run ?? []), [laneViews]);
  const durationMs = Math.max(1, ...runs.map((run) => run.durationMs));
  const stops = useMemo(() => compareStops(runs), [runs]);
  const replay = useTraceReplay(durationMs, stops);

  const replayRef = useRef(replay);
  replayRef.current = replay;
  // A new message shows live again, on the newest prompt.
  useEffect(() => {
    if (!running) return;
    replayRef.current.exit();
    setPromptNumber(null);
  }, [running]);
  const pauseOnUnmount = useCallback(() => () => replayRef.current.pause(), []);

  const value: CompareReplay | null = enabled
    ? {
        lanes: laneViews,
        replay,
        durationMs,
        running,
        prompts,
        prompt,
        selectPrompt: (number) => {
          replay.exit();
          setPromptNumber(number);
        },
        openLaneId,
        openLane,
        pauseOnUnmount,
      }
    : null;

  return (
    <ReportTraceContext.Provider value={report}>
      <CompareReplayContext.Provider value={value}>{children}</CompareReplayContext.Provider>
    </ReportTraceContext.Provider>
  );
}
