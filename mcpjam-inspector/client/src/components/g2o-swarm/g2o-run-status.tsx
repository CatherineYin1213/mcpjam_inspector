/**
 * How a run's status shows: a tinted badge with a pulsing dot while it runs,
 * a progress bar under the report header, and the live sessions of the open
 * run merged into its rail card (the runs list reloads only when a status
 * changes).
 */
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import type { G2ORun, G2ORunSummary, G2OSession } from "./g2o-swarm-api";

export function RunningDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2 shrink-0 rounded-full bg-success animate-pulse motion-reduce:animate-none", className)}
    />
  );
}

const STATUS_CLASS: Record<G2ORunSummary["status"], string> = {
  running: "bg-success/15 text-foreground",
  done: "",
  errored: "bg-destructive/15 text-foreground",
  stopped: "bg-muted text-foreground",
};

const STATUS_LABEL: Record<G2ORunSummary["status"], string> = {
  running: "Running",
  done: "Done",
  errored: "Errored",
  stopped: "Stopped",
};

export function G2ORunStatusBadge({ status }: { status: G2ORunSummary["status"] }) {
  return (
    <Badge variant={status === "done" ? "outline" : undefined} className={cn("gap-1.5", STATUS_CLASS[status])}>
      {status === "running" ? <RunningDot /> : null}
      {STATUS_LABEL[status]}
    </Badge>
  );
}

export const sessionFinished = (s: G2OSession) => s.status === "done" || s.status === "errored";

/** The planned session count: every goal times every trial. */
export const plannedSessions = (run: G2ORun) => run.config.goalIds.length * run.config.trials;

/** A progress bar and the current phase, shown only while the run is going. */
export function G2ORunProgress({ run }: { run: G2ORun }) {
  if (run.status !== "running") return null;
  const total = plannedSessions(run);
  const done = run.sessions.filter(sessionFinished).length;
  const inFlight = run.sessions.filter((s) => s.status === "running").length;
  return (
    <div className="space-y-1.5 rounded-lg border border-success/40 bg-success/10 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <RunningDot />
        <span className="font-medium">{run.phase || "Running"}</span>
        <span className="text-muted-foreground">
          {done} of {total} sessions done{inFlight ? ` · ${inFlight} in progress` : ""}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Sessions done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-success transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
    </div>
  );
}

function sessionOutcome(s: G2OSession): "pass" | "fail" | "open" {
  if (s.status === "errored") return "fail";
  if (!s.verification) return "open";
  return s.verification.pass ? "pass" : "fail";
}

/** The rail's runs, with the open run's status and session results taken from its live detail. */
export function withLiveRun(runs: G2ORunSummary[], run: G2ORun | null): G2ORunSummary[] {
  if (!run) return runs;
  return runs.map((r) =>
    r.id === run.id ? { ...r, status: run.status, outcomes: run.sessions.map(sessionOutcome) } : r,
  );
}

function SessionStateBadge({ session }: { session: G2OSession }) {
  if (session.status === "queued") return <Badge variant="outline">Queued</Badge>;
  if (session.status === "running") {
    return (
      <Badge className="gap-1.5 bg-success/15 text-foreground">
        <RunningDot />
        Running
      </Badge>
    );
  }
  const outcome = sessionOutcome(session);
  if (outcome === "open") return <Badge variant="outline">Grading</Badge>;
  return (
    <Badge className={outcome === "pass" ? "bg-success/15 text-foreground" : "bg-destructive/15 text-foreground"}>
      {session.status === "errored" ? "Errored" : outcome === "pass" ? "Pass" : "Fail"}
    </Badge>
  );
}

/**
 * The Summary tab while a run is going: its sessions so far, since the
 * headline numbers wait for the report the run writes when it finishes.
 */
export function G2ORunInProgress({ run, onWatch }: { run: G2ORun; onWatch: () => void }) {
  if (run.status !== "running" || run.report) return null;
  return (
    <section aria-labelledby="g2o-in-progress" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <h3 id="g2o-in-progress" className="text-sm font-semibold">
          In progress
        </h3>
        <span className="flex-1 text-xs text-muted-foreground">
          The headline numbers appear when the run finishes; failed sessions show under Needs a look as they finish.
        </span>
        <Button variant="outline" size="sm" onClick={onWatch}>
          Watch sessions
        </Button>
      </div>
      {run.sessions.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Planning the waves; sessions start shortly.</p>
      ) : (
        <ul className="divide-y divide-border">
          {run.sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {s.persona.name} · trial {s.trial}
                <span className="ml-2 font-mono text-xs text-muted-foreground">{s.goalId}</span>
              </span>
              {s.status === "queued" ? null : (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {s.toolCalls.length} tool calls · {s.messages.length} messages
                </span>
              )}
              <SessionStateBadge session={s} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
