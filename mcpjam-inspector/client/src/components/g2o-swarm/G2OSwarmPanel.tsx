/**
 * G2O swarm (local): pick a suite (dataset × environment) and goals, launch a
 * run, and read the report. Runs in the local inspector server; nothing goes
 * to the backend. Data loads through `useG2OQuery`; a running run is followed
 * by long polling.
 */
import { isLocalDemo } from "@/lib/runtime-config";
import { useMemo, useState } from "react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { G2ORescoreBar } from "./G2ORescoreBar";
import { G2ORunReport } from "./G2ORunReport";
import {
  fetchRun,
  fetchRuns,
  fetchSuites,
  fetchTasks,
  LEGACY_SUITE_ID,
  stopRun,
  type G2ORun,
  type G2OSplit,
  type G2OSuite,
} from "./g2o-swarm-api";

function splitBadgeLabel(split?: G2OSplit): string | null {
  if (split === "main") return "main split";
  if (split === "extended") return "extended (excluded from main)";
  if (split === "authored") return "authored (excluded from main)";
  return null;
}
import { LaunchForm } from "./g2o-launch-form";
import { useG2OQuery } from "./use-g2o-query";

const loadSuites = (_key: string, signal: AbortSignal) => fetchSuites(signal);
const loadRuns = (_key: string, signal: AbortSignal) => fetchRuns(signal);
const loadTasks = (key: string, signal: AbortSignal) => fetchTasks(key.slice("tasks:".length), signal);
const loadRun = (key: string, signal: AbortSignal, previous: G2ORun | null) =>
  fetchRun(key.slice("run:".length), previous?.updatedAt, signal);
const isRunning = (run: G2ORun) => run.status === "running";

function SuitePicker({
  suites,
  value,
  onChange,
}: {
  suites: G2OSuite[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-xs text-muted-foreground">Dataset and environment</span>
      <Select value={value ?? undefined} onValueChange={onChange}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder="Loading suites…" />
        </SelectTrigger>
        <SelectContent>
          {suites.map((suite) => (
            <SelectItem key={suite.id} value={suite.id}>
              {suite.dataset.label} · {suite.environment.label}
              {suite.split && suite.split !== "main" ? ` [${suite.split}]` : ""}
              {suite.ready ? "" : " (not set up)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function G2OSwarmPanel() {
  const suitesQuery = useG2OQuery("suites", loadSuites);
  const suites = useMemo(() => suitesQuery.data ?? [], [suitesQuery.data]);
  const [chosenSuiteId, setChosenSuiteId] = useState<string | null>(null);
  const suiteId =
    chosenSuiteId ?? suites.find((s) => s.ready)?.id ?? suites[0]?.id ?? null;
  const suite = suites.find((s) => s.id === suiteId) ?? null;

  const tasksQuery = useG2OQuery(suiteId ? `tasks:${suiteId}` : null, loadTasks);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const runQuery = useG2OQuery(selectedId ? `run:${selectedId}` : null, loadRun, isRunning);
  const run = runQuery.data;

  // Launching bumps the list; a followed run finishing changes its status, which refreshes it too.
  const [launches, setLaunches] = useState(0);
  const runsQuery = useG2OQuery(`runs:${launches}:${run?.id ?? ""}:${run?.status ?? ""}`, loadRuns);
  const runs = runsQuery.data ?? [];

  const [splitFilter, setSplitFilter] = useState<"all" | G2OSplit>("all");
  const filteredRuns = useMemo(
    () => (splitFilter === "all" ? runs : runs.filter((r) => (r.split ?? "main") === splitFilter)),
    [runs, splitFilter],
  );

  const suiteLabel = (id: string) => {
    const match = suites.find((s) => s.id === id);
    return match ? `${match.dataset.id} · ${match.environment.label}` : id;
  };

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[380px] shrink-0 space-y-6 overflow-y-auto border-r border-border p-5">
        <div>
          <h2 className="text-base font-semibold">G2O swarm (local)</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isLocalDemo() && import.meta.env.VITE_DEMO_CODEX_ONLY === "true"
              ? "Benchmark goals on a live MCP server. Each session is graded by its final state."
              : "Benchmark goals on a live MCP server. Graded by end state; the LLM judge runs beside it for comparison."}
          </p>
        </div>
        <SuitePicker suites={suites} value={suiteId} onChange={setChosenSuiteId} />
        {suite?.split ? (
          <div className="flex items-center gap-2">
            <Badge variant={suite.split === "main" ? "secondary" : "outline"}>
              {splitBadgeLabel(suite.split)}
            </Badge>
          </div>
        ) : null}
        {suitesQuery.error ? <p className="text-sm text-destructive">{suitesQuery.error}</p> : null}
        {tasksQuery.error ? <p className="text-sm text-destructive">{tasksQuery.error}</p> : null}
        {suite ? (
          <LaunchForm
            key={suite.id}
            suite={suite}
            tasks={tasksQuery.data?.tasks ?? []}
            defaults={tasksQuery.data?.defaults ?? null}
            localOnly={tasksQuery.data?.localOnly ?? false}
            onLaunched={(id) => {
              setSelectedId(id);
              setLaunches((n) => n + 1);
            }}
          />
        ) : null}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Runs</h3>
            {runs.some((r) => r.split && r.split !== "main") ? (
              <div className="flex flex-wrap gap-1" role="group" aria-label="Filter runs by split">
                {(["all", "main", "extended", "authored"] as const).map((value) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={splitFilter === value ? "secondary" : "ghost"}
                    className="h-6 px-2 text-xs capitalize"
                    onClick={() => setSplitFilter(value)}
                  >
                    {value}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
          {filteredRuns.length === 0 ? <p className="text-sm text-muted-foreground">No runs yet.</p> : null}
          {filteredRuns.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id)}
              className={cn(
                "w-full rounded-lg border border-border p-2 text-left text-sm hover:bg-muted/40",
                selectedId === r.id && "bg-muted",
              )}
            >
              <div className="flex justify-between gap-2">
                <span className="font-mono text-xs">{r.id}</span>
                <span className="text-xs text-muted-foreground">
                  {r.split && r.split !== "main" ? `${r.split} · ` : ""}
                  {r.status}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {suiteLabel(r.suite)} · {new Date(r.createdAt).toLocaleString()} · {r.goals} goals
                {r.statePassRate !== undefined ? ` · ${Math.round(r.statePassRate * 100)}% pass` : ""}
              </div>
            </button>
          ))}
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-6">
        {runQuery.error ? <p className="mb-4 text-sm text-destructive">{runQuery.error}</p> : null}
        {run?.status === "done" ? (
          <G2ORescoreBar
            key={run.id}
            run={run}
            onRescored={(id) => {
              setSelectedId(id);
              setLaunches((n) => n + 1);
            }}
          />
        ) : null}
        {run ? (
          <G2ORunReport
            run={run}
            suiteLabel={suiteLabel(run.config.suite ?? LEGACY_SUITE_ID)}
            split={suites.find((s) => s.id === (run.config.suite ?? LEGACY_SUITE_ID))?.split}
            onStop={() => {
              void stopRun(run.id);
            }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Start a run or pick one from the list.
          </div>
        )}
      </main>
    </div>
  );
}
