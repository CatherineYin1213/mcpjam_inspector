/**
 * Cross-run views for the local Swarms pages: how each persona fared across
 * every saved run, and the sessions of recent runs. Reads the run files only.
 */
import { currentPersona } from "./persona.js";
import { personaRows, useBucket } from "./report.js";
import { loadAllRuns } from "./store.js";
import { suiteIdOf } from "./suites.js";
import type { PersonaSpec, RunRecord, SessionRecord } from "./types.js";

export type PersonaStats = {
  persona: PersonaSpec;
  disposition: string;
  label: string;
  runs: number;
  sessions: number;
  /** Sessions graded by end state, and how many passed. */
  graded: number;
  passed: number;
  /** Sessions the LLM judge scored, and how many it passed. */
  judged: number;
  judgePassed: number;
  sentiment: Record<"satisfied" | "neutral" | "dissatisfied" | "unclear", number>;
  /** Satisfied but failed, or dissatisfied but passed. */
  discordant: number;
  meanToolCalls: number;
};

export type SessionGroup = {
  run: {
    id: string;
    suite: string;
    createdAt: number;
    harness: string;
    agentModel: string;
    personaModel: string;
    statePassRate?: number;
  };
  sessions: SessionRecord[];
};

function finishedRuns(suite: string | undefined): RunRecord[] {
  return loadAllRuns().filter(
    (run) => run.status === "done" && (!suite || suiteIdOf(run.config) === suite),
  );
}

export function personaStats(suite?: string): PersonaStats[] {
  const runs = finishedRuns(suite);
  const sessions = runs.flatMap((run) => run.sessions.map((session) => ({ run, session })));
  const byPersona = new Map<string, Array<{ run: RunRecord; session: SessionRecord }>>();
  for (const item of sessions) {
    const key = item.session.persona.id;
    byPersona.set(key, [...(byPersona.get(key) ?? []), item]);
  }
  return [...byPersona.values()].map((items) => {
    const list = items.map((item) => item.session);
    const [row] = personaRows(list);
    const graded = list.filter((s) => s.verification);
    const judged = list.filter((s) => s.judge?.status === "graded");
    const sentiment = { satisfied: 0, neutral: 0, dissatisfied: 0, unclear: 0 };
    let discordant = 0;
    for (const s of list) {
      const bucket = useBucket(s);
      sentiment[bucket] += 1;
      const pass = s.verification?.pass;
      if ((bucket === "satisfied" && pass === false) || (bucket === "dissatisfied" && pass === true)) {
        discordant += 1;
      }
    }
    return {
      persona: currentPersona(row.persona),
      disposition: row.disposition,
      label: row.label,
      runs: new Set(items.map((item) => item.run.id)).size,
      sessions: list.length,
      graded: graded.length,
      passed: row.passed,
      judged: judged.length,
      judgePassed: judged.filter((s) => s.judge?.status === "graded" && s.judge.passed).length,
      sentiment,
      discordant,
      meanToolCalls: list.length
        ? list.reduce((sum, s) => sum + s.toolCalls.length, 0) / list.length
        : 0,
    };
  });
}

export function sessionGroups(suite?: string, limit = 20): SessionGroup[] {
  return finishedRuns(suite)
    .slice(0, limit)
    .map((run) => ({
      run: {
        id: run.id,
        suite: suiteIdOf(run.config),
        createdAt: run.createdAt,
        harness: run.config.harness ?? "direct",
        agentModel: run.config.agentModel,
        personaModel: run.config.personaModel,
        statePassRate: run.report?.metrics.statePassRate,
      },
      sessions: run.sessions.map((s) => ({ ...s, persona: currentPersona(s.persona) })),
    }));
}
