/**
 * Persona sentiment + Session flow for one run, from the TNT-LLM analysis
 * (`server/g2o-swarm/flow`). Each column is a taxonomy a model wrote from this
 * run's sessions; ribbons where a positive user met a failed end state (or a
 * negative user a passed one) are flagged. Clicking a theme or ribbon lists
 * its sessions with the user's own words behind each sentiment label.
 */
import { useMemo, useState } from "react";
import { Info } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@mcpjam/design-system/tooltip";
import { FlowSankeyDiagram } from "@/components/shared/usage-insights/flow-sankey-diagram";
import { STAGE_COLOR } from "@/components/shared/usage-insights/insights-sankey";
import type { InsightsSankey, InsightsSankeyNode } from "@/hooks/useUsageInsights";
import { G2OFlowSessions, type FlowSelection } from "./G2OFlowSessions";
import { G2OPersonaSentiment } from "./G2OPersonaSentiment";
import {
  fetchFlow,
  startFlow,
  type G2OFlowAxis,
  type G2OFlowReport,
  type G2OFlowState,
  type G2OFlowStatus,
  type G2ORun,
} from "./g2o-swarm-api";
import { useG2OQuery } from "./use-g2o-query";

const AXES: G2OFlowAxis[] = ["goal", "behavior", "outcome", "sentiment"];
const TITLES: Record<G2OFlowAxis, string> = {
  goal: "Goal",
  behavior: "Behavior",
  outcome: "Outcome",
  sentiment: "Sentiment",
};
const pct = (v: number | undefined) => (v === undefined ? "n/a" : `${Math.round(v * 100)}%`);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Query key `flow:<runId>:<starts>`; a new start changes the key and reloads.
const loadFlow = (key: string, signal: AbortSignal, previous: G2OFlowState | null) =>
  fetchFlow(
    key.split(":")[1],
    previous?.status.state === "running" ? previous.status.updatedAt : undefined,
    signal,
  );
const isAnalyzing = (data: G2OFlowState) => data.status.state === "running";

function Progress({ status }: { status: Extract<G2OFlowStatus, { state: "running" }> }) {
  const share = status.total ? status.done / status.total : 0;
  return (
    <div className="space-y-1.5 rounded-lg border border-border bg-card p-3" role="status">
      <div className="flex justify-between text-xs">
        <span>{status.phase}</span>
        <span className="tabular-nums text-muted-foreground">
          {status.done}/{status.total}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary transition-[width]" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

function Taxonomies({ report }: { report: G2OFlowReport }) {
  return (
    <details className="rounded-lg border border-border bg-card p-3 text-sm">
      <summary className="cursor-pointer text-xs font-medium">Taxonomies ({report.method.name})</summary>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {AXES.map((axis) => {
          const taxonomy = report.taxonomies[axis];
          return (
            <div key={axis} className="space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: STAGE_COLOR[axis].head }}>
                {TITLES[axis]}
              </div>
              <ul className="space-y-1">
                {taxonomy.categories.map((c) => (
                  <li key={c.id} className="text-xs">
                    <span className="font-medium">{c.name}</span>
                    {c.tone ? <span className="text-muted-foreground"> ({c.tone})</span> : null}
                    <span className="text-muted-foreground">: {c.description}</span>
                  </li>
                ))}
              </ul>
              <div className="text-[11px] text-muted-foreground">
                {taxonomy.history.map((h) => `${h.step} ${h.categories}`).join(" → ")}
                {report.method.classifierAgreement[axis] !== undefined
                  ? ` · classifier agreement ${pct(report.method.classifierAgreement[axis])}`
                  : ""}
              </div>
            </div>
          );
        })}
      </div>
      {report.method.labelErrors?.length ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {report.method.labelErrors.length} label batches failed and were labeled by the classifier:{" "}
          {report.method.labelErrors.join("; ")}
        </p>
      ) : null}
    </details>
  );
}

export function G2OSessionFlow({ run }: { run: G2ORun }) {
  const [starts, setStarts] = useState(0);
  const [startError, setStartError] = useState<string | null>(null);
  const query = useG2OQuery(`flow:${run.id}:${starts}`, loadFlow, isAnalyzing);
  const report = query.data?.report ?? null;
  const status = query.data?.status ?? { state: "idle" };
  const running = status.state === "running";
  const failure = startError ?? query.error ?? (status.state === "error" ? status.error : null);

  const analyze = () => {
    setStartError(null);
    startFlow(run.id)
      .then(() => setStarts((n) => n + 1))
      .catch((e: unknown) => setStartError(errorText(e)));
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {report
            ? `TNT-LLM taxonomies by ${report.model} · ${report.method.llmLabeled} sessions labeled by the model, ${report.method.classifierLabeled} by the classifier · ${report.usage.calls} model calls`
            : "Not analyzed yet. TNT-LLM summarizes each session, grows a taxonomy per column over minibatches, then labels every session."}
        </p>
        <Button size="sm" variant={report ? "outline" : "default"} disabled={running || run.status === "running"} onClick={analyze}>
          {running ? "Analyzing…" : report ? "Re-analyze" : "Analyze with TNT-LLM"}
        </Button>
      </div>
      {status.state === "running" ? <Progress status={status} /> : null}
      {failure ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">Analysis failed: {failure}</div>
      ) : null}
      {report ? <FlowBody key={`${run.id}:${report.createdAt}`} run={run} report={report} /> : null}
    </div>
  );
}

/** Keyed by report, so a new analysis clears the selection. */
function FlowBody({ run, report }: { run: G2ORun; report: G2OFlowReport }) {
  const [selection, setSelection] = useState<FlowSelection | null>(null);
  const sankey = useMemo<InsightsSankey<G2OFlowAxis>>(
    () => ({ ...report.sankey, stages: AXES.map((id) => ({ id, label: TITLES[id] })) }),
    [report],
  );
  const selectedKeys = useMemo(() => new Set(selection?.nodeIds ?? []), [selection]);
  return (
    <>
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Persona sentiment</h3>
        <G2OPersonaSentiment personas={report.personas} />
      </section>
      <section className="space-y-3">
        <div className="rounded-lg border border-border bg-card p-4">
          <FlowSankeyDiagram<G2OFlowAxis>
            sankey={sankey}
            stages={AXES}
            stageTitles={TITLES}
            stageColors={STAGE_COLOR}
            unitNoun="sessions"
            discordantHighlight
            contentLayout
            ariaLabel="Session flow: goal, behavior, outcome, sentiment"
            selectedKeys={selectedKeys}
            onSelectNode={(node: InsightsSankeyNode<G2OFlowAxis>) =>
              setSelection({ nodeIds: [node.id], title: `${TITLES[node.stage]}: ${node.label}` })
            }
            onSelectLink={(source, target) =>
              setSelection({ nodeIds: [source.id, target.id], title: `${source.label} → ${target.label}` })
            }
            toolbar={
              <div className="flex items-center gap-2 pb-2">
                <h3 className="text-sm font-semibold">Session flow</h3>
                <Tooltip delayDuration={200}>
                  <TooltipTrigger asChild>
                    <button type="button" aria-label="About the session flow" className="text-muted-foreground hover:text-foreground">
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-xs">
                    <p>Each column is a taxonomy written from this run's sessions.</p>
                    <p>Red ribbons: the user's tone disagrees with the verified end state.</p>
                  </TooltipContent>
                </Tooltip>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {report.metrics.positiveOnFailed} positive on a failed end state ·{" "}
                  {report.metrics.politenessOnlyOnFailed} courtesy only on failed · {report.metrics.passed}/
                  {report.metrics.verified} passed
                </span>
              </div>
            }
          />
        </div>
        {selection ? (
          <G2OFlowSessions report={report} run={run} selection={selection} onClose={() => setSelection(null)} />
        ) : (
          <p className="text-xs text-muted-foreground">
            Click a theme or ribbon to see its sessions and the evidence behind each label.
          </p>
        )}
      </section>
      <Taxonomies report={report} />
    </>
  );
}
