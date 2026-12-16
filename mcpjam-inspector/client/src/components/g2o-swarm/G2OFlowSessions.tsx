/**
 * Sessions behind a Session-flow theme or ribbon: the four summaries, the
 * user's quote and what the sentiment reading rests on, and the end state.
 */
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import type { G2OFlowAxis, G2OFlowBasis, G2OFlowReport, G2ORun } from "./g2o-swarm-api";

export type FlowSelection = { nodeIds: string[]; title: string };

const BASIS_LABEL: Record<G2OFlowBasis, string> = {
  explicit: "Explicit evaluation",
  politeness_only: "Courtesy only",
  insufficient: "Too little to tell",
};

function matches(row: G2OFlowReport["labels"][number], nodeIds: string[]): boolean {
  return nodeIds.every((id) => {
    const [axis, ...rest] = id.split(":");
    return row.labels[axis as G2OFlowAxis]?.categoryId === rest.join(":");
  });
}

export function G2OFlowSessions({
  report,
  run,
  selection,
  onClose,
}: {
  report: G2OFlowReport;
  run: G2ORun;
  selection: FlowSelection;
  onClose: () => void;
}) {
  const rows = report.labels.filter((row) => matches(row, selection.nodeIds));
  const summaries = new Map(report.summaries.map((s) => [s.sessionId, s]));
  const sessions = new Map(run.sessions.map((s) => [s.id, s]));
  const nameOf = (axis: G2OFlowAxis, id: string) =>
    report.taxonomies[axis].categories.find((c) => c.id === id)?.name ?? "Not analyzed";
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="g2o-flow-sessions">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">
          {selection.title} <span className="font-normal text-muted-foreground">· {rows.length} sessions</span>
        </h4>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const summary = summaries.get(row.sessionId);
          const session = sessions.get(row.sessionId);
          return (
            <li key={row.sessionId} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{row.sessionId}</span>
                <span className="text-xs text-muted-foreground">{session?.persona.name}</span>
                <Badge
                  variant="outline"
                  className={cn(
                    row.verified === true && "border-success/40 text-success",
                    row.verified === false && "border-destructive/40 text-destructive",
                  )}
                >
                  {row.verified === null ? "Unverified" : row.verified ? "Passed" : row.partial ? "Partial" : "Failed"}
                </Badge>
                {row.discordant ? (
                  <Badge variant="outline" className="border-destructive/40 text-destructive">
                    Tone disagrees with end state
                  </Badge>
                ) : null}
              </div>
              {summary ? (
                <dl className="grid gap-x-3 gap-y-1 text-xs md:grid-cols-[7rem_1fr]">
                  {(["goal", "behavior", "outcome"] as const).map((axis) => (
                    <div key={axis} className="contents">
                      <dt className="text-muted-foreground">{nameOf(axis, row.labels[axis].categoryId)}</dt>
                      <dd>{summary[axis]}</dd>
                    </div>
                  ))}
                  <dt className="text-muted-foreground">{nameOf("sentiment", row.labels.sentiment.categoryId)}</dt>
                  <dd className="space-y-1">
                    <div>{summary.sentiment}</div>
                    {summary.quote ? <blockquote className="border-l-2 border-border pl-2 italic">“{summary.quote}”</blockquote> : null}
                    <div className="text-muted-foreground">
                      Basis: {BASIS_LABEL[summary.basis]} · tone {summary.tone} · labeled by {row.labels.sentiment.source}
                      {summary.error ? ` · summary failed: ${summary.error}` : ""}
                    </div>
                  </dd>
                </dl>
              ) : null}
              {session?.verification && !session.verification.pass ? (
                <p className="text-xs text-muted-foreground">End state: {session.verification.missingOrWrong.join("; ")}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
