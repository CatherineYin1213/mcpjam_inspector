import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod/v4";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { withEnvironmentHeld } from "../../g2o-swarm/environment-restore.js";
import type { SuiteSession } from "../../g2o-swarm/suite.js";
import type { G2OTask } from "../../g2o-swarm/types.js";
import { localHostSetupProblem } from "../local-host-driver.js";
import { runAgent, supported, type Trial } from "./execute.js";
import { gradeTrial, type Grade } from "./grade.js";
import type { Plan } from "./plan.js";

export function save(path: string, value: unknown) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, path);
}

const home = () => join(homedir(), ".mcpjam");

function configure(plan: Plan) {
  const problem = localHostSetupProblem(plan.harness);
  if (problem) throw new Error(problem);
  process.env.MCPJAM_LOCAL_SECRETS = "1";
  // This command owns prepare -> run -> verify -> reset under one reservation.
  // The generic restore hook would reset before we can inspect the end state.
  delete process.env.G2O_EVAL_RESTORE;
  if (
    plan.suite.info.id === "workbench-linear" &&
    !process.env.G2O_LINEAR_WB_API_KEY
  ) {
    const path = process.env.G2O_ENV_FILE || join(home(), "g2o.env");
    const key =
      existsSync(path) &&
      parseEnv(readFileSync(path, "utf8")).G2O_LINEAR_WB_API_KEY;
    if (!key)
      throw new Error("Configure G2O_LINEAR_WB_API_KEY in ~/.mcpjam/g2o.env.");
    process.env.G2O_LINEAR_WB_API_KEY = key;
  }
  const missing = plan.suite.readiness();
  if (missing.length) throw new Error(missing.join(" "));
}

export function setupProblems(plan: Plan) {
  const previous = {
    MCPJAM_LOCAL_SECRETS: process.env.MCPJAM_LOCAL_SECRETS,
    G2O_EVAL_RESTORE: process.env.G2O_EVAL_RESTORE,
    G2O_LINEAR_WB_API_KEY: process.env.G2O_LINEAR_WB_API_KEY,
  };
  try {
    if (!supported(plan.suite.info.id)) return ["Suite adapter not available."];
    configure(plan);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : "Local setup failed."];
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

export function manifest(plan: Plan) {
  return {
    protocol: 2,
    harness: plan.harness,
    model: plan.model,
    effort: plan.effort,
    suite: plan.suite.info.id,
    trials: plan.trials,
    judge: plan.judge,
    writable: plan.writable,
    goals: plan.goals.map((t) => ({
      id: t.goal_id,
      hash: createHash("sha256").update(JSON.stringify(t)).digest("hex"),
    })),
  };
}

export function initialize(plan: Plan) {
  return initializePlan(plan.out, plan.resume, manifest(plan));
}

export function initializePlan(
  out: string | undefined,
  resume: boolean,
  expected: unknown,
) {
  const base =
    out ??
    join(
      home(),
      "g2o-evaluate",
      new Date().toISOString().replace(/[:.]/g, "-"),
    );
  const path = join(base, "manifest.json");
  if (resume) {
    if (
      !existsSync(path) ||
      !isDeepStrictEqual(
        JSON.parse(readFileSync(path, "utf8")),
        JSON.parse(JSON.stringify(expected)),
      )
    ) {
      throw new Error(
        "The saved plan does not match this command and dataset.",
      );
    }
  } else {
    if (existsSync(base))
      throw new Error(
        "Output directory already exists. Use --resume or a new --out.",
      );
    mkdirSync(base, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify(expected, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  }
  return base;
}

/** Only a completed reset can make a write trial eligible for scoring. */
export async function inFixture<T>(
  env: SuiteSession,
  work: () => Promise<T>,
  onClean?: () => Promise<void>,
) {
  try {
    await env.prepare();
    try {
      return await work();
    } finally {
      const leftover = await env.reset();
      if (leftover.length)
        throw new Error(
          `Reset left ${leftover.length} unresolved changes. Check the test environment.`,
        );
      await onClean?.();
    }
  } finally {
    await env.close();
  }
}

const identity = z.object({
  goal: z.string(),
  trial: z.number().int().positive(),
  folder: z.string(),
  startedAt: z.string(),
});
const receipt = identity.extend({
  verdict: z.enum(["pass", "fail", "review", "infra"]),
  method: z.string(),
  evidence: z.unknown().optional(),
  reset: z.enum(["verified", "unconfirmed", "read only"]),
  runId: z.string().optional(),
  usage: z
    .object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cachedReadTokens: z.number(),
      totalTokens: z.number().optional(),
    })
    .optional(),
  costUsd: z.number().nullable().optional(),
  latencyMs: z.number().optional(),
  calls: z.number().optional(),
});
type Row = z.infer<typeof receipt>;

async function executeOne(
  plan: Plan,
  task: G2OTask,
  trial: number,
  base: string,
): Promise<Row> {
  const folder = mkdtempSync(
    join(base, `attempt-${encodeURIComponent(task.goal_id)}-${trial}-`),
  );
  const id = {
    trial,
    goal: task.goal_id,
    folder: basename(folder),
    startedAt: new Date().toISOString(),
  };
  save(join(folder, "attempt.json"), id);
  let clean = false;
  let data: Trial | undefined;
  let grade: Grade;
  let phase = "open";
  try {
    const env = await plan.suite.open();
    phase = "prepare";
    grade = await inFixture(
      env,
      async () => {
        phase = "execute";
        data = await runAgent(plan, task, env, trial);
        save(join(folder, "trace.json"), data);
        phase = "verify";
        const result = await gradeTrial(plan, task, env, data);
        phase = "reset";
        return result;
      },
      async () => {
        if (plan.writable) {
          const after = await env.verifyWave([], { judgeModel: "" });
          if (after.unattributed.length)
            throw new Error("Unresolved fixture changes after reset.");
        }
        clean = true;
      },
    );
  } catch (error) {
    // Never copy a provider's error body (which can contain account data)
    // into the summary. Preserve any completed turn and its meter separately.
    grade = {
      verdict: "infra",
      method: `${phase} failed`,
      evidence: { error: error instanceof Error ? error.name : "unknown" },
    };
  }
  const row: Row = {
    ...id,
    ...grade,
    reset: plan.writable ? (clean ? "verified" : "unconfirmed") : "read only",
    runId: data?.runId,
    usage: data?.result.usage,
    costUsd: data?.result.costUsd,
    latencyMs: data?.result.latencyMs,
    calls: data?.calls.length,
  };
  save(join(folder, "grade.json"), row);
  return row;
}

/** Rebuild the summary from the immutable receipts, even after a crash
 * between persisting a grade and writing the aggregate. */
export function recover(plan: Plan, base: string, reportOnly = false) {
  const rows: Row[] = [];
  for (const dir of readdirSync(base, { withFileTypes: true })) {
    if (!dir.isDirectory() || !dir.name.startsWith("attempt-")) continue;
    const path = join(base, dir.name);
    const done = join(path, "grade.json");
    const id = identity.parse(
      JSON.parse(readFileSync(join(path, "attempt.json"), "utf8")),
    );
    const row: Row = existsSync(done)
      ? receipt.parse(JSON.parse(readFileSync(done, "utf8")))
      : {
          ...id,
          verdict: "infra",
          method: "interrupted",
          reset: plan.writable ? "unconfirmed" : "read only",
        };
    if (
      id.folder !== dir.name ||
      row.folder !== id.folder ||
      row.goal !== id.goal ||
      row.trial !== id.trial ||
      row.trial > plan.trials ||
      !plan.goals.some((t) => t.goal_id === row.goal)
    )
      throw new Error("Invalid trial receipt.");
    if (!reportOnly && plan.writable && row.reset !== "verified")
      throw new Error(
        "Reset unconfirmed. Inspect the reserved test environment before starting a new batch.",
      );
    if (row.verdict !== "infra" && !existsSync(join(path, "trace.json")))
      throw new Error("Missing completed trial trace.");
    rows.push(row);
  }
  return rows.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

export function summarize(data: Row[]) {
  const count = (verdict: Grade["verdict"]) =>
    data.filter((item) => item.verdict === verdict).length;
  const passed = count("pass");
  const scored = passed + count("fail");
  const metered = data.flatMap((item) =>
    item.usage?.totalTokens === undefined ? [] : [item.usage.totalTokens],
  );
  return {
    scored,
    passed,
    passRate: scored ? passed / scored : null,
    pending: count("review"),
    reportedAgentTokens: metered.reduce((sum, n) => sum + n, 0),
    attemptsWithoutTotal: data.length - metered.length,
    infrastructure: count("infra"),
    rows: data,
  };
}

export async function runBatch(
  plan: Plan,
  log: (line: string) => void,
  stop: AbortSignal,
) {
  if (!supported(plan.suite.info.id))
    throw new Error("This suite has no scoped Evaluate adapter.");
  if (plan.dry || plan.check || !plan.model)
    throw new Error("Supply a model and an executable plan.");
  const base = initialize(plan);
  log(`Local results: ${base}`);
  const lock = plan.writable
    ? join(home(), `g2o-${plan.suite.info.environment.id}.lock`)
    : join(base, "run.lock");
  mkdirSync(home(), { recursive: true, mode: 0o700 });
  const previous = {
    LOCAL_EVALS_DIR: process.env.LOCAL_EVALS_DIR,
    MCPJAM_LOCAL_SECRETS: process.env.MCPJAM_LOCAL_SECRETS,
    G2O_EVAL_RESTORE: process.env.G2O_EVAL_RESTORE,
    G2O_LINEAR_WB_API_KEY: process.env.G2O_LINEAR_WB_API_KEY,
  };
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    process.env.LOCAL_EVALS_DIR = base;
    const summary = join(base, "summary.json");
    const data = recover(plan, base);
    save(summary, summarize(data));
    let configured = false;
    const run = async () => {
      for (let n = 1; n <= plan.trials; n++) {
        for (const task of plan.goals) {
          stop.throwIfAborted();
          const id = task.goal_id;
          const existing = data.filter((r) => r.goal === id && r.trial === n);
          if (existing.some((r) => r.verdict !== "infra")) continue;
          if (!configured) {
            configure(plan);
            configured = true;
          }
          log(`Running ${id} · trial ${n}/${plan.trials}`);
          const row = await executeOne(plan, task, n, base);
          data.push(row);
          save(summary, summarize(data));
          log(
            `${row.verdict} · ${row.method} · tool calls ${row.calls ?? "unknown"} · tokens ${row.usage?.totalTokens ?? "unknown"}`,
          );
          if (row.reset === "unconfirmed")
            throw new Error(
              "Reset unconfirmed. Inspect the reserved test environment before starting a new batch.",
            );
          if (row.verdict === "infra")
            throw new Error(
              "Infrastructure failure. Inspect the trace before resuming.",
            );
        }
      }
    };
    if (plan.writable)
      await withEnvironmentHeld(
        plan.suite.info.environment.id.replaceAll("-", "_"),
        run,
      );
    else await run();
    return summarize(data);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    unlinkSync(lock);
  }
}
