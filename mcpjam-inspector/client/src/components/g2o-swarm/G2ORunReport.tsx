/**
 * One run's report: summary, headline numbers, the TNT-LLM persona sentiment
 * and Session flow (with the fixed-label flow beside it),
 * satisfaction x end-state outcome, per-goal verdicts, and the sessions.
 */
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { G2OSankey } from "./G2OSankey";
import { G2OSessionFlow } from "./G2OSessionFlow";
import { G2OSessionList } from "./G2OSessionList";
import type { G2ORun, G2OSplit } from "./g2o-swarm-api";

const HARNESS_LABELS: Record<NonNullable<G2ORun["config"]["harness"]>, string> = {
  direct: "Direct API",
  codex: "Codex App Server",
  antigravity: "Antigravity (agy acp)",
  "claude-code": "Claude Code",
};

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {note ? <div className="mt-0.5 text-xs text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function G2ORunReport({
  run,
  suiteLabel,
  split,
  onStop,
}: {
  run: G2ORun;
  suiteLabel: string;
  split?: G2OSplit;
  onStop: () => void;
}) {
  const report = run.report;
  const judgeSkipped = run.config.skipJudgeAndClassifier;
  const done = run.sessions.filter((s) => s.status === "done" || s.status === "errored").length;
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">Run {run.id}</h2>
            <Badge variant="outline">{run.status}</Badge>
            {split ? (
              <Badge variant={split === "main" ? "secondary" : "outline"}>
                {split === "main" ? "main split" : `${split} (excluded from main)`}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {suiteLabel} · {run.phase} · {done}/{run.config.goalIds.length * run.config.trials} sessions ·{" "}
            {run.waves.length} waves · {HARNESS_LABELS[run.config.harness ?? "direct"]} ·{" "}
            {run.config.agentModel}
            {run.config.harness === "codex" && " · Medium reasoning"}
            {run.config.harness === "antigravity" &&
              run.config.thoughtLevel &&
              ` · ${run.config.thoughtLevel} thought`}
            {run.config.skipJudgeAndClassifier && " · end-state only"}
          </p>
        </div>
        {run.status === "running" ? (
          <Button variant="outline" size="sm" onClick={onStop}>
            Stop run
          </Button>
        ) : null}
      </header>

      {run.error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{run.error}</div>
      ) : null}
      {run.leftovers.length ? (
        <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          The run could not delete these created issues, so they are still in the workspace. Delete them by
          hand:{" "}
          {run.leftovers.join(", ")}
        </div>
      ) : null}

      {report ? (
        <>
          <Section title="Finding summary">
            <p className="text-base">{report.summary}</p>
          </Section>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric
              label="End-state pass rate"
              value={pct(report.metrics.statePassRate)}
              note={report.metrics.sessions === 1 ? "1 session" : `${report.metrics.sessions} sessions`}
            />
            <Metric
              label="LLM judge pass rate"
              value={judgeSkipped ? "Skipped" : pct(report.metrics.judgePassRate)}
              note={judgeSkipped ? undefined : `agrees with end state ${pct(report.metrics.judgeStateAgreement)}`}
            />
            <Metric label="Sessions with unrequested changes" value={String(report.metrics.collateralSessions)} />
            <Metric
              label="Per session"
              value={`${report.metrics.toolCallsPerSession.toFixed(1)} calls`}
              note={`${Math.round(report.metrics.tokensPerSession / 1000)}k tokens · p50 ${(report.metrics.latencyP50Ms / 1000).toFixed(0)}s · ${pct(report.metrics.toolErrorRate)} tool errors`}
            />
          </div>

          <G2OSessionFlow run={run} />

          <details className="rounded-lg border border-border bg-card p-3">
            <summary className="cursor-pointer text-xs font-medium">
              Fixed-label flow (single-call classifier, for comparison)
            </summary>
            <div className="mt-3">
              <G2OSankey nodes={report.sankey.nodes} links={report.sankey.links} />
            </div>
          </details>

          <Section title="Satisfaction (USE) × end-state outcome">
            <table className="w-full max-w-xl text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-2">User sentiment</th>
                  <th className="p-2 text-right">Passed</th>
                  <th className="p-2 text-right">Failed</th>
                </tr>
              </thead>
              <tbody>
                {(["satisfied", "neutral", "dissatisfied", "unclear"] as const).map((bucket) => (
                  <tr key={bucket} className="border-b border-border">
                    <td className="p-2 capitalize">{bucket}</td>
                    <td className="p-2 text-right tabular-nums">{report.useByOutcome[bucket].pass}</td>
                    <td className="p-2 text-right tabular-nums">{report.useByOutcome[bucket].fail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">
              Satisfied-but-failed and dissatisfied-but-passed are the cases where satisfaction and success disagree.
            </p>
          </Section>

          <Section title="Goals">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="p-2">Goal</th>
                  <th className="p-2">Verdict (end state)</th>
                  <th className="p-2 text-right">Trials</th>
                  <th className="p-2 text-right">End-state passes</th>
                  <th className="p-2 text-right">Judge passes</th>
                  <th className="p-2 text-right">Judge errors</th>
                </tr>
              </thead>
              <tbody>
                {report.goals.map((g) => (
                  <tr key={g.goalId} className="border-b border-border">
                    <td className="p-2 font-mono text-xs">{g.goalId}</td>
                    <td className="p-2">{g.verdict}</td>
                    <td className="p-2 text-right tabular-nums">{g.trials}</td>
                    <td className="p-2 text-right tabular-nums">
                      {g.verified ? `${g.statePassed}/${g.verified}` : "—"}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {judgeSkipped ? "Skipped" : g.judged ? `${g.judgePassed}/${g.judged}` : "—"}
                    </td>
                    <td className="p-2 text-right tabular-nums">{g.judgeErrors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </>
      ) : null}

      {run.unattributed.length ? (
        <Section title="Changes no session explains">
          <ul className="list-disc pl-5 text-sm">
            {run.unattributed.map((u) => (
              <li key={`${u.trial}-${u.wave}`}>
                Trial {u.trial}, wave {u.wave}: {u.keys.join(", ")}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Sessions">
        <G2OSessionList sessions={run.sessions} />
      </Section>
    </div>
  );
}
