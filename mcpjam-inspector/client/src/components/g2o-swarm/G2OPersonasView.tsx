/**
 * Local Swarms "Personas" page: how each simulated user fared across every
 * finished G2O run, graded by end state, with the judge and sentiment beside it.
 */
import { useState } from "react";
import { Badge } from "@mcpjam/design-system/badge";
import { fetchPersonaStats, type G2OPersonaStats, type G2OSuite } from "./g2o-swarm-api";
import { G2OSuiteFilter } from "./G2OSuiteFilter";
import { useG2OQuery } from "./use-g2o-query";

const loadPersonaStats = (key: string, signal: AbortSignal) =>
  fetchPersonaStats(key.slice("personas:".length) || null, signal);

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

function SentimentCell({ stats }: { stats: G2OPersonaStats }) {
  const { satisfied, neutral, dissatisfied, unclear } = stats.sentiment;
  return (
    <span className="tabular-nums">
      {satisfied} / {neutral} / {dissatisfied} / {unclear}
    </span>
  );
}

export function G2OPersonasView({ suites }: { suites: G2OSuite[] }) {
  const [suite, setSuite] = useState<string | null>(null);
  const query = useG2OQuery(`personas:${suite ?? ""}`, loadPersonaStats);
  const rows = query.data ?? [];

  return (
    <div className="h-full space-y-5 overflow-y-auto p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Personas (local)</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each simulated user across every finished G2O run, graded by end state.
          </p>
        </div>
        <G2OSuiteFilter suites={suites} value={suite} onChange={setSuite} />
      </div>
      {query.error ? <p className="text-sm text-destructive">{query.error}</p> : null}
      {!query.loading && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No finished runs yet. Start one from Overview.</p>
      ) : null}
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2">Persona</th>
              <th className="p-2">Disposition</th>
              <th className="p-2 text-right">Runs</th>
              <th className="p-2 text-right">Sessions</th>
              <th className="p-2 text-right">End state passed</th>
              <th className="p-2 text-right">Judge passed</th>
              <th className="p-2 text-right" title="Satisfied / neutral / dissatisfied / unclear">
                Sentiment (S/N/D/U)
              </th>
              <th className="p-2 text-right" title="Satisfied but failed, or dissatisfied but passed">
                Disagreements
              </th>
              <th className="p-2 text-right">Tool calls / session</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.persona.id} className="border-t border-border align-top">
                <td className="p-2">
                  <div className="font-medium">{row.persona.name}</div>
                  <div className="text-xs text-muted-foreground">{row.persona.style}</div>
                </td>
                <td className="p-2">
                  <Badge variant="outline" className="uppercase tracking-wide">
                    {row.label}
                  </Badge>
                </td>
                <td className="p-2 text-right tabular-nums">{row.runs}</td>
                <td className="p-2 text-right tabular-nums">{row.sessions}</td>
                <td className="p-2 text-right tabular-nums">
                  {row.passed}/{row.graded} ({percent(row.passed, row.graded)})
                </td>
                <td className="p-2 text-right tabular-nums">
                  {row.judgePassed}/{row.judged} ({percent(row.judgePassed, row.judged)})
                </td>
                <td className="p-2 text-right">
                  <SentimentCell stats={row} />
                </td>
                <td className="p-2 text-right tabular-nums">{row.discordant}</td>
                <td className="p-2 text-right tabular-nums">{row.meanToolCalls.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
