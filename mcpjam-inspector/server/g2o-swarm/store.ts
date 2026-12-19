/**
 * Run records on the developer's machine: `~/.mcpjam/g2o-swarm/runs/<id>.json`.
 * Nothing is sent to the MCPJam backend.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { goalCounts } from "./goal-counts.js";
import { getSuite, suiteIdOf } from "./suites.js";
import type { G2OSplit } from "./suite.js";
import type { RunRecord, SessionRecord } from "./types.js";

export function runsDir(): string {
  const dir =
    process.env.G2O_SWARM_RUNS_DIR?.trim() || join(homedir(), ".mcpjam", "g2o-swarm", "runs");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function saveRun(run: RunRecord): void {
  run.updatedAt = Date.now();
  const file = join(runsDir(), `${run.id}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(run, null, 2));
  renameSync(tmp, file);
}

export function loadRun(id: string): RunRecord | null {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  try {
    const run = JSON.parse(readFileSync(join(runsDir(), `${id}.json`), "utf8")) as RunRecord;
    // Reconstruct missing denominators for older reports without rewriting the file.
    for (const goal of run.report?.goals ?? []) {
      if (goal.verified === undefined || goal.judged === undefined) {
        const trials = run.sessions.filter(
          (s) => s.goalId === goal.goalId && (s.status === "done" || s.status === "errored"),
        );
        Object.assign(goal, goalCounts(trials));
      }
      if (run.config.skipJudgeAndClassifier) goal.judgeErrors = 0;
    }
    return run;
  } catch {
    return null;
  }
}

export type RunSummary = Pick<RunRecord, "id" | "createdAt" | "updatedAt" | "status" | "phase"> & {
  suite: string;
  split?: G2OSplit;
  goals: number;
  sessions: number;
  statePassRate?: number;
  summary?: string;
  harness: NonNullable<RunRecord["config"]["harness"]>;
  agentModel: string;
  trials: number;
  /** One entry per session, in order: its end-state result, or "open" until it is graded. */
  outcomes: SessionResult[];
};

export type SessionResult = "pass" | "fail" | "open";

function sessionResult(session: SessionRecord): SessionResult {
  if (session.status === "errored") return "fail";
  if (!session.verification) return "open";
  return session.verification.pass ? "pass" : "fail";
}

function suiteSplit(id: string): G2OSplit {
  try {
    return getSuite(id).info.split;
  } catch {
    return "main";
  }
}

export function listRuns(): RunSummary[] {
  const out: RunSummary[] = [];
  for (const name of readdirSync(runsDir())) {
    if (!name.endsWith(".json")) continue;
    const run = loadRun(name.slice(0, -5));
    if (!run) continue;
    const suite = suiteIdOf(run.config);
    out.push({
      id: run.id,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      status: run.status,
      phase: run.phase,
      suite,
      split: suiteSplit(suite),
      goals: run.config.goalIds.length,
      sessions: run.sessions.length,
      statePassRate: run.report?.metrics.statePassRate,
      summary: run.report?.summary,
      harness: run.config.harness ?? "direct",
      agentModel: run.config.agentModel,
      trials: run.config.trials,
      outcomes: run.sessions.map(sessionResult),
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Every saved run, newest first. */
export function loadAllRuns(): RunRecord[] {
  const runs: RunRecord[] = [];
  for (const name of readdirSync(runsDir())) {
    if (!name.endsWith(".json")) continue;
    const run = loadRun(name.slice(0, -5));
    if (run) runs.push(run);
  }
  return runs.sort((a, b) => b.createdAt - a.createdAt);
}
