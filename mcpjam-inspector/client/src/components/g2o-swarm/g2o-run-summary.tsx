/**
 * A run report's Summary tab: the headline numbers, then "Needs a look", the
 * sessions whose end state failed, that errored, or where the LLM judge
 * disagrees with the end-state check.
 */
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import type { G2ORun, G2OSession } from "./g2o-swarm-api";
import { judgeDisagrees } from "./G2OSessionList";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div data-slot="section-label" className="text-xs text-muted-foreground">
        {label}
      </div>
      <div data-slot="stat-value" className="mt-1 text-xl font-semibold tabular-nums">
        {value}
      </div>
      {note ? <div className="mt-0.5 text-xs text-muted-foreground">{note}</div> : null}
    </div>
  );
}

export function G2ORunMetrics({ run }: { run: G2ORun }) {
  const report = run.report;
  if (!report) return null;
  const m = report.metrics;
  const judgeSkipped = run.config.skipJudgeAndClassifier;
  const passed = Math.round(m.statePassRate * m.sessions);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Metric
        label="End state"
        value={`${passed}/${m.sessions}`}
        note={`${pct(m.statePassRate)} passed · decides the verdict`}
      />
      <Metric
        label="LLM judge"
        value={judgeSkipped ? "Skipped" : pct(m.judgePassRate)}
        note={judgeSkipped ? undefined : `agrees with end state ${pct(m.judgeStateAgreement)}`}
      />
      <Metric label="Unrequested changes" value={String(m.collateralSessions)} note="sessions that changed other data" />
      <Metric
        label="Per session"
        value={`${m.toolCallsPerSession.toFixed(1)} calls`}
        note={`${Math.round(m.tokensPerSession / 1000)}k tokens · p50 ${(m.latencyP50Ms / 1000).toFixed(0)}s · ${pct(m.toolErrorRate)} tool errors`}
      />
    </div>
  );
}

/** Why a session is worth opening, in one line. */
function lookReason(session: G2OSession): string {
  if (session.status === "errored") return session.error ?? "The session errored.";
  const v = session.verification;
  if (v && !v.pass) {
    const first = v.missingOrWrong[0] ?? v.collateral[0];
    return first ? `End-state check: ${first}` : "The end-state check failed.";
  }
  return "The LLM judge failed it; the end-state check passed.";
}

export function needsALook(sessions: G2OSession[]): G2OSession[] {
  return sessions.filter(
    (s) => s.status === "errored" || s.verification?.pass === false || judgeDisagrees(s),
  );
}

export function G2ONeedsALook({
  run,
  onOpenSession,
}: {
  run: G2ORun;
  onOpenSession: (id: string) => void;
}) {
  const sessions = needsALook(run.sessions);
  const graded = run.sessions.some((s) => s.verification || s.status === "errored");
  if (!graded) return null;
  return (
    <section aria-labelledby="g2o-needs-a-look" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-baseline gap-2 border-b border-border px-4 py-3">
        <h3 id="g2o-needs-a-look" className="text-sm font-semibold">
          Needs a look
        </h3>
        <span className="text-xs text-muted-foreground">failed end state, errors, or the judge disagrees</span>
      </div>
      {sessions.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {run.status === "running"
            ? "Nothing to review so far: every graded session passed. More arrive as sessions finish."
            : "Nothing to review: every graded session passed and the judge agreed."}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-[240px] flex-1">
                <div className="text-sm font-medium">
                  {s.persona.name} · trial {s.trial}
                </div>
                <div className="font-mono text-xs text-muted-foreground">{s.goalId}</div>
                <div className="mt-0.5 text-sm">{lookReason(s)}</div>
              </div>
              {s.status === "errored" ? (
                <Badge className="bg-destructive/15 text-foreground">errored</Badge>
              ) : s.verification ? (
                <Badge className={s.verification.pass ? "bg-success/15 text-foreground" : "bg-destructive/15 text-foreground"}>
                  end state {s.verification.pass ? "pass" : "fail"}
                </Badge>
              ) : null}
              {s.judge?.status === "graded" ? (
                <Badge variant="outline">
                  judge {s.judge.verdict} {s.judge.score.toFixed(2)}
                </Badge>
              ) : null}
              <Button variant="outline" size="sm" onClick={() => onOpenSession(s.id)}>
                Open session
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
