/**
 * One run's report: a header with the run's settings and actions, then four
 * tabs. Summary has the headline numbers and the sessions that need a look;
 * Flow has the TNT-LLM persona sentiment and Session flow, the fixed-label
 * flow and satisfaction x end-state outcome; Goals and Sessions list each.
 */
import { useState, type ReactNode } from "react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@mcpjam/design-system/tabs";
import { G2ORescoreButton } from "./G2ORescoreButton";
import { G2OSankey } from "./G2OSankey";
import { G2OSessionFlow } from "./G2OSessionFlow";
import { G2OSessionList } from "./G2OSessionList";
import { G2ONeedsALook, G2ORunMetrics } from "./g2o-run-summary";
import {
  G2ORunInProgress,
  G2ORunProgress,
  G2ORunStatusBadge,
  plannedSessions,
  sessionFinished,
} from "./g2o-run-status";
import { HARNESS_LABELS, type G2ORun, type G2OSplit } from "./g2o-swarm-api";

type ReportTab = "summary" | "flow" | "goals" | "sessions";
const isReportTab = (value: string): value is ReportTab =>
  value === "summary" || value === "flow" || value === "goals" || value === "sessions";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function RunHeader({
  run,
  title,
  split,
  onStop,
  onRescored,
  onRunAgain,
}: {
  run: G2ORun;
  title: string;
  split?: G2OSplit;
  onStop: () => void;
  onRescored: (id: string) => void;
  onRunAgain: () => void;
}) {
  const done = run.sessions.filter(sessionFinished).length;
  const c = run.config;
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <G2ORunStatusBadge status={run.status} />
          {split ? (
            <Badge variant={split === "main" ? "secondary" : "outline"}>
              {split === "main" ? "main split" : `${split} (excluded from main)`}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {new Date(run.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
          {HARNESS_LABELS[c.harness ?? "direct"]} · {c.agentModel}
          {c.harness === "codex" && " · Medium reasoning"}
          {c.harness === "antigravity" && c.thoughtLevel && ` · ${c.thoughtLevel} thought`}
          {c.skipJudgeAndClassifier && " · end-state only"} · {plural(c.goalIds.length, "goal")} ×{" "}
          {plural(c.trials, "trial")} · {done}/{plannedSessions(run)} sessions ·{" "}
          {plural(run.waves.length, "wave")}
        </p>
        <p className="font-mono text-xs text-muted-foreground">
          {run.id}
          {run.rescoredFrom ? ` · re-scored from ${run.rescoredFrom}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {run.status === "running" ? (
          <Button variant="outline" size="sm" onClick={onStop}>
            Stop run
          </Button>
        ) : (
          <>
            {run.status === "done" ? <G2ORescoreButton key={run.id} run={run} onRescored={onRescored} /> : null}
            <Button variant="outline" size="sm" onClick={onRunAgain}>
              Run again
            </Button>
          </>
        )}
      </div>
    </header>
  );
}

export function G2ORunReport({
  run,
  title,
  split,
  onStop,
  onRescored,
  onRunAgain,
}: {
  run: G2ORun;
  /** The suite's dataset and environment. */
  title: string;
  split?: G2OSplit;
  onStop: () => void;
  onRescored: (id: string) => void;
  onRunAgain: () => void;
}) {
  const report = run.report;
  const judgeSkipped = run.config.skipJudgeAndClassifier;
  const [tab, setTab] = useState<ReportTab>("summary");
  const [openSession, setOpenSession] = useState<string | null>(null);
  const pending = <p className="text-sm text-muted-foreground">This appears when the run finishes.</p>;

  return (
    <div className="space-y-6">
      <RunHeader
        run={run}
        title={title}
        split={split}
        onStop={onStop}
        onRescored={onRescored}
        onRunAgain={onRunAgain}
      />
      <G2ORunProgress run={run} />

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

      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (isReportTab(value)) setTab(value);
        }}
      >
        <TabsList>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="flow">Flow</TabsTrigger>
          <TabsTrigger value="goals">Goals</TabsTrigger>
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="space-y-6 pt-4">
          <G2ORunMetrics run={run} />
          <G2ORunInProgress run={run} onWatch={() => setTab("sessions")} />
          {report ? <p className="text-sm text-muted-foreground">{report.summary}</p> : null}
          <G2ONeedsALook
            run={run}
            onOpenSession={(id) => {
              setOpenSession(id);
              setTab("sessions");
            }}
          />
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
          {!report && (run.status === "stopped" || run.status === "errored") ? (
            <p className="text-sm text-muted-foreground">No report: the run ended before it finished.</p>
          ) : null}
        </TabsContent>

        <TabsContent value="flow" className="space-y-8 pt-4">
          {report ? (
            <>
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
                  Satisfied-but-failed and dissatisfied-but-passed are the cases where satisfaction and success
                  disagree.
                </p>
              </Section>
            </>
          ) : (
            pending
          )}
        </TabsContent>

        <TabsContent value="goals" className="pt-4">
          {report ? (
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
          ) : (
            pending
          )}
        </TabsContent>

        <TabsContent value="sessions" className="pt-4">
          <G2OSessionList key={openSession ?? "none"} sessions={run.sessions} initialOpenId={openSession} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
