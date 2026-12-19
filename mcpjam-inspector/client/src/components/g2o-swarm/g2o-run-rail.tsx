/**
 * The Swarm runs rail: every saved run, newest first and grouped by day. A
 * card names the suite and agent and shows one square per session, so a
 * failure is visible before the run is opened.
 */
import { useMemo, type ReactNode } from "react";
import { cn } from "@mcpjam/design-system/cn";
import { HARNESS_SHORT_LABELS, type G2ORunSummary, type G2OSuite } from "./g2o-swarm-api";
import { RunningDot } from "./g2o-run-status";

const RESULT_CLASS = {
  pass: "bg-success",
  fail: "bg-destructive ring-1 ring-foreground",
  open: "bg-muted-foreground/30",
} as const;

const dayLabel = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const timeLabel = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The suite's dataset and environment, e.g. "G2O diagrams · Excalidraw". The
 * dataset's own label also carries counts in parentheses, which the New run
 * sheet shows; here they only crowd the title.
 */
export function suiteTitle(suites: G2OSuite[], id: string): string {
  const match = suites.find((s) => s.id === id);
  if (!match) return id;
  return `${match.dataset.label.replace(/\s*\(.*\)$/, "")} · ${match.environment.label}`;
}

function resultNote(run: G2ORunSummary): string {
  const outcomes = run.outcomes ?? [];
  const graded = outcomes.filter((o) => o !== "open").length;
  const passed = outcomes.filter((o) => o === "pass").length;
  const failed = graded - passed;
  const parts: string[] = [];
  if (graded) parts.push(`${passed}/${graded} passed`);
  else if (run.statePassRate !== undefined) parts.push(`${Math.round(run.statePassRate * 100)}% pass`);
  if (run.status === "running") {
    const planned = run.trials ? run.goals * run.trials : outcomes.length;
    return `Running · ${graded}/${planned} done${failed ? ` · ${failed} failed` : ""}`;
  }
  if (run.status !== "done") parts.push(run.status);
  else if (failed) parts.push(`${failed} to review`);
  return parts.join(" · ");
}

function RunCard({
  run,
  suites,
  selected,
  onSelect,
}: {
  run: G2ORunSummary;
  suites: G2OSuite[];
  selected: boolean;
  onSelect: () => void;
}) {
  const outcomes = run.outcomes ?? [];
  const running = run.status === "running";
  // While running, the sessions not started yet show as empty outlines.
  const notStarted = running && run.trials ? Math.max(0, run.goals * run.trials - outcomes.length) : 0;
  const agent = [run.harness ? HARNESS_SHORT_LABELS[run.harness] : null, run.agentModel].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full flex-col gap-1.5 rounded-lg border p-2.5 text-left text-sm transition-colors",
        selected ? "border-foreground bg-accent" : "border-border bg-card hover:bg-muted",
        running && !selected && "border-success/60 bg-success/5",
      )}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{suiteTitle(suites, run.suite)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{timeLabel(run.createdAt)}</span>
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {agent ? `${agent} · ` : ""}
        {plural(run.goals, "goal")}
        {run.trials ? ` × ${run.trials}` : ""}
        {run.split && run.split !== "main" ? ` · ${run.split}` : ""}
      </span>
      <span className="flex flex-wrap items-center gap-[3px]">
        {running ? <RunningDot className="mr-1" /> : null}
        {outcomes.slice(0, 40).map((result, i) => (
          <span
            key={i}
            aria-hidden="true"
            className={cn(
              "size-2",
              running && result === "open"
                ? "bg-success/40 animate-pulse motion-reduce:animate-none"
                : RESULT_CLASS[result],
            )}
          />
        ))}
        {Array.from({ length: Math.min(notStarted, 40 - Math.min(outcomes.length, 40)) }, (_, i) => (
          <span key={`planned-${i}`} aria-hidden="true" className="size-2 border border-muted-foreground/50" />
        ))}
        <span className={cn("text-xs", outcomes.length + notStarted > 0 && "ml-1.5", running && "font-medium text-foreground")}>
          {resultNote(run)}
        </span>
      </span>
    </button>
  );
}

export function G2ORunRail({
  runs,
  suites,
  selectedId,
  onSelect,
  action,
}: {
  runs: G2ORunSummary[];
  suites: G2OSuite[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The New run button, beside the heading. */
  action?: ReactNode;
}) {
  const days = useMemo(() => {
    const byDay = new Map<string, G2ORunSummary[]>();
    for (const run of runs) {
      const day = dayLabel(run.createdAt);
      byDay.set(day, [...(byDay.get(day) ?? []), run]);
    }
    return [...byDay.entries()];
  }, [runs]);

  return (
    <aside aria-labelledby="g2o-run-history" className="flex w-[300px] shrink-0 flex-col border-r border-border">
      <div className="flex min-h-12 items-center gap-2 border-b border-border px-4 py-2">
        <h2 id="g2o-run-history" className="text-sm font-semibold">
          History
        </h2>
        {runs.length ? <span className="text-xs text-muted-foreground">{plural(runs.length, "run")}</span> : null}
        <div className="flex-1" />
        {action}
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {runs.length === 0 ? <p className="px-1 text-sm text-muted-foreground">No runs yet.</p> : null}
        {days.map(([day, dayRuns]) => (
          <section key={day} aria-label={day} className="space-y-2">
            <h3 data-slot="section-label" className="px-1 text-xs font-medium text-muted-foreground">
              {day}
            </h3>
            {dayRuns.map((run) => (
              <RunCard
                key={run.id}
                run={run}
                suites={suites}
                selected={run.id === selectedId}
                onSelect={() => onSelect(run.id)}
              />
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}
