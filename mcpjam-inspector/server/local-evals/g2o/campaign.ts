import { existsSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  initializePlan,
  manifest,
  recover,
  runBatch,
  save,
  setupProblems,
  summarize,
} from "./batch.js";
import { taskServer } from "./matrix.js";
import type { Matrix, Plan } from "./plan.js";

export function describe(plan: Plan) {
  const counts = new Map<string, number>();
  for (const task of plan.goals) {
    const name = taskServer(plan.suite, task);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([server, goals]) => ({
    split: plan.suite.info.split,
    suite: plan.suite.info.id,
    server,
    goals,
    sessions: goals * plan.trials,
  }));
}

export function preflight(batches: readonly Plan[]) {
  return batches.flatMap((batch) =>
    setupProblems(batch).map(
      (problem) => batch.suite.info.id + " — " + problem,
    ),
  );
}

export function resultsFor(plan: Matrix, base: string) {
  const suites = plan.batches.map((batch) => {
    const folder = join(base, batch.suite.info.id);
    const saved = existsSync(join(folder, "manifest.json"));
    const attempts = saved ? recover(batch, folder, true) : [];
    const { rows, ...totals } = summarize(attempts);
    return {
      suite: batch.suite.info.id,
      split: batch.suite.info.split,
      expected: batch.goals.length * plan.trials,
      ...totals,
      remaining:
        batch.goals.length * plan.trials - totals.scored - totals.pending,
      rows: rows.map((row) => ({
        ...row,
        server: taskServer(
          batch.suite,
          batch.goals.find((t) => t.goal_id === row.goal)!,
        ),
      })),
    };
  });
  const splits = [...new Set(suites.map((s) => s.split))].map((split) => {
    const group = suites.filter((s) => s.split === split);
    const { rows, ...totals } = summarize(group.flatMap((s) => s.rows));
    const expected = group.reduce((a, s) => a + s.expected, 0);
    return {
      split,
      expected,
      remaining: expected - totals.scored - totals.pending,
      ...totals,
    };
  });
  return {
    harness: plan.harness,
    model: plan.model,
    trials: plan.trials,
    splits,
    suites,
  };
}

/** Leave a frozen route before the first task. A resume never picks a new server. */
export async function runCampaign(
  plan: Matrix,
  log: (message: string) => void,
  stop: AbortSignal,
) {
  if (plan.dry || plan.check || !plan.model)
    throw new Error("Supply an executable plan.");
  const base = initializePlan(plan.out, plan.resume, {
    kind: "dataset_v2",
    selection: plan.split,
    allServers: plan.allServers,
    batches: plan.batches.map(manifest),
  });
  log("Local results: " + base);
  const lock = join(base, "campaign.lock");
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  const update = () => {
    const current = resultsFor(plan, base);
    save(join(base, "summary.json"), current);
    return current;
  };
  try {
    const current = update();
    const remaining = plan.batches.filter(
      (_, i) => current.suites[i].remaining,
    );
    const problems = preflight(remaining);
    if (problems.length) throw new Error(problems.join("\n"));
    for (const batch of remaining) {
      stop.throwIfAborted();
      const out = join(base, batch.suite.info.id);
      const resume = plan.resume && existsSync(join(out, "manifest.json"));
      try {
        await runBatch({ ...batch, out, resume }, log, stop);
      } finally {
        update();
      }
    }
    return update();
  } finally {
    unlinkSync(lock);
  }
}
