/**
 * G2O swarm (local): the saved runs on the left, the selected run's report on
 * the right, and New run, a sheet to pick a suite, goals and agent and launch.
 * Runs in the local inspector server; nothing goes to the backend. Data loads
 * through `useG2OQuery`; a running run is followed by long polling.
 */
import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { G2ONewRunSheet } from "./g2o-new-run-sheet";
import { G2ORunRail, suiteTitle } from "./g2o-run-rail";
import { G2ORunReport } from "./G2ORunReport";
import { withLiveRun } from "./g2o-run-status";
import {
  fetchRun,
  fetchRuns,
  fetchSuites,
  LEGACY_SUITE_ID,
  stopRun,
  type G2ORun,
  type G2ORunConfig,
  type G2ORunSummary,
} from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

// Query loaders. Keys carry every input, so each is a plain module-level function.
const loadSuites = (_key: string, signal: AbortSignal) => fetchSuites(signal);
const loadRuns = (_key: string, signal: AbortSignal) => fetchRuns(signal);
const loadRun = (key: string, signal: AbortSignal, previous: G2ORun | null) =>
  fetchRun(key.slice("run:".length), previous?.updatedAt, signal);
const isRunning = (run: G2ORun) => run.status === "running";

/** New run's sheet; `key` changes on each opening so the form starts fresh. */
type SheetState = { open: boolean; key: string; initial?: G2ORunConfig };

export function G2OSwarmPanel() {
  const suitesQuery = useG2OQuery("suites", loadSuites);
  const suites = useMemo(() => suitesQuery.data ?? [], [suitesQuery.data]);

  const [chosenId, setChosenId] = useState<string | null>(null);
  // Launching bumps the list; a followed run finishing changes its status, which refreshes it too.
  // The list picks the default run, so the run's status reaches the list's key through state.
  const [launches, setLaunches] = useState(0);
  const [followed, setFollowed] = useState("");
  const runsQuery = useG2OQuery(`runs:${launches}:${followed}`, loadRuns);
  // A new key starts with no data; keep showing the last list so the selection holds while it reloads.
  const [lastRuns, setLastRuns] = useState<G2ORunSummary[] | null>(null);
  if (runsQuery.data && runsQuery.data !== lastRuns) setLastRuns(runsQuery.data);
  const runs = runsQuery.data ?? lastRuns ?? [];
  // With nothing picked yet, open only a run that is going; a finished one would read as the current state.
  const selectedId = chosenId ?? runs.find((r) => r.status === "running")?.id ?? null;
  const runQuery = useG2OQuery(selectedId ? `run:${selectedId}` : null, loadRun, isRunning);
  const run = runQuery.data?.id === selectedId ? runQuery.data : null;
  const runKey = run ? `${run.id}:${run.status}` : null;
  if (runKey !== null && runKey !== followed) setFollowed(runKey);
  const railRuns = useMemo(() => withLiveRun(runs, run), [runs, run]);

  const [sheet, setSheet] = useState<SheetState>({ open: false, key: "new:0" });
  const openSheet = (key: string, initial?: G2ORunConfig) => setSheet({ open: true, key, initial });
  const showRun = (id: string) => {
    setChosenId(id);
    setLaunches((n) => n + 1);
  };
  const runSuite = run ? (run.config.suite ?? LEGACY_SUITE_ID) : null;
  const noRuns = lastRuns !== null && runs.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1">
        <G2ORunRail
          runs={railRuns}
          suites={suites}
          selectedId={selectedId}
          onSelect={setChosenId}
          action={
            noRuns ? null : (
              <Button size="sm" onClick={() => openSheet(`new:${launches}`)}>
                <Plus aria-hidden="true" className="size-4" />
                New run
              </Button>
            )
          }
        />
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          {suitesQuery.error ? <p className="mb-4 text-sm text-destructive">{suitesQuery.error}</p> : null}
          {runQuery.error ? <p className="mb-4 text-sm text-destructive">{runQuery.error}</p> : null}
          {run && runSuite ? (
            <G2ORunReport
              key={run.id}
              run={run}
              title={suiteTitle(suites, runSuite)}
              split={suites.find((s) => s.id === runSuite)?.split}
              onStop={() => {
                void stopRun(run.id);
              }}
              onRescored={showRun}
              onRunAgain={() => openSheet(`again:${run.id}`, run.config)}
            />
          ) : noRuns ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
              <p>No runs yet. Pick a suite and goals to start the first one.</p>
              <Button size="sm" onClick={() => openSheet("new:first")}>
                <Plus aria-hidden="true" className="size-4" />
                New run
              </Button>
            </div>
          ) : lastRuns && !selectedId ? (
            <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Pick a run on the left to open its report.
            </p>
          ) : null}
        </main>
      </div>
      <G2ONewRunSheet
        key={sheet.key}
        open={sheet.open}
        onOpenChange={(open) => setSheet((prev) => ({ ...prev, open }))}
        suites={suites}
        initial={sheet.initial}
        onLaunched={showRun}
      />
    </div>
  );
}
