/**
 * Local Swarms "Sessions" page: every session of the most recent finished G2O
 * runs, grouped by run, with the same expandable detail as a run report.
 */
import { useState } from "react";
import { fetchSessionGroups, HARNESS_LABELS, type G2OSuite } from "./g2o-swarm-api";
import { G2OSessionList } from "./G2OSessionList";
import { G2OSuiteFilter } from "./G2OSuiteFilter";
import { useG2OQuery } from "./use-g2o-query";

const loadSessionGroups = (key: string, signal: AbortSignal) =>
  fetchSessionGroups(key.slice("sessions:".length) || null, signal);

export function G2OSessionsView({ suites }: { suites: G2OSuite[] }) {
  const [suite, setSuite] = useState<string | null>(null);
  const query = useG2OQuery(`sessions:${suite ?? ""}`, loadSessionGroups);
  const groups = query.data ?? [];
  const suiteLabel = (id: string) => {
    const match = suites.find((s) => s.id === id);
    return match ? `${match.dataset.id} · ${match.environment.label}` : id;
  };

  return (
    <div className="h-full space-y-5 overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Sessions (local)</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Sessions from the 20 most recent finished G2O runs. Open a row for the conversation, end-state check, labels
            and judge.
          </p>
        </div>
        <G2OSuiteFilter suites={suites} value={suite} onChange={setSuite} />
      </div>
      {query.error ? <p className="text-sm text-destructive">{query.error}</p> : null}
      {!query.loading && groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No finished runs yet. Start one from Overview.</p>
      ) : null}
      {groups.map(({ run, sessions }) => (
        <section key={run.id} className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
            <span className="font-mono text-xs">{run.id}</span>
            <span className="text-muted-foreground">
              {suiteLabel(run.suite)} · {new Date(run.createdAt).toLocaleString()} · agent {run.agentModel}
              {run.harness ? ` (${HARNESS_LABELS[run.harness]})` : ""}
              {run.personaModel ? ` · simulated user ${run.personaModel}` : ""}
              {run.statePassRate !== undefined ? ` · ${Math.round(run.statePassRate * 100)}% pass` : ""}
            </span>
          </div>
          <G2OSessionList sessions={sessions} />
        </section>
      ))}
    </div>
  );
}
