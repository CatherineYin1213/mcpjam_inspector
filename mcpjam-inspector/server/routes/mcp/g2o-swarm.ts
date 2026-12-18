/**
 * G2O swarm routes — `/api/mcp/g2o-swarm/*`, local builds only (the whole
 * `/api/mcp` tree is unmounted when hosted, and the session middleware guards
 * it with the inspector session token). Endpoints that depend on the dataset
 * take a `suite` id (dataset × environment); it defaults to the first suite.
 */
import { Hono } from "hono";
import {
  ANTIGRAVITY_AUX_DEFAULT_MODEL,
  ANTIGRAVITY_DEFAULT_MODEL,
  listAntigravityModels,
} from "../../g2o-swarm/antigravity.js";
import { isLocalAntigravityLlmMode } from "../../g2o-swarm/llm.js";
import {
  defaultConfig,
  readiness,
  recoverInterruptedRuns,
  rejudgeRun,
  startRun,
  stopRun,
} from "../../g2o-swarm/runner.js";
import { personaStats, sessionGroups } from "../../g2o-swarm/insights.js";
import { withCurrentPersonas } from "../../g2o-swarm/persona.js";
import { getSuite, listSuites } from "../../g2o-swarm/suites.js";
import { listRuns, loadRun } from "../../g2o-swarm/store.js";
import { flowStatus, loadFlow, startFlow, type FlowRequest } from "../../g2o-swarm/flow/store.js";
import type { RunConfig } from "../../g2o-swarm/types.js";

const g2oSwarm = new Hono();

// Runs left as running by an earlier server process can no longer finish;
// mark them stopped before the first request reads them.
g2oSwarm.use(async (_c, next) => {
  recoverInterruptedRuns();
  await next();
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

g2oSwarm.get("/antigravity/models", async (c) => {
  try {
    return c.json(await listAntigravityModels());
  } catch (error) {
    return c.json({ error: message(error) }, 500);
  }
});

g2oSwarm.get("/suites", (c) =>
  c.json({
    suites: listSuites().map((suite) => ({ ...suite.info, ...readiness(suite) })),
  }),
);

g2oSwarm.get("/status", (c) => {
  try {
    const suite = getSuite(c.req.query("suite"));
    return c.json({ ...readiness(suite), tasks: suite.tasks().length, suite: suite.info });
  } catch (error) {
    return c.json({ ready: false, reasons: [`G2O-Bench data not found: ${message(error)}`], tasks: 0 });
  }
});

g2oSwarm.get("/tasks", (c) => {
  try {
    const suite = getSuite(c.req.query("suite"));
    const localOnly = isLocalAntigravityLlmMode();
    return c.json({
      tasks: suite.tasks().map((task) => {
        const group = suite.group(task);
        return {
          goalId: task.goal_id,
          templateId: group.id,
          template: group.label,
          type: task.type,
          text: task.turns.join(" "),
        };
      }),
      defaults: defaultConfig(
        localOnly
          ? {
              suite: suite.info.id,
              harness: "antigravity",
              agentModel: ANTIGRAVITY_DEFAULT_MODEL,
              personaModel: ANTIGRAVITY_AUX_DEFAULT_MODEL,
              judgeModel: ANTIGRAVITY_AUX_DEFAULT_MODEL,
            }
          : { suite: suite.info.id },
      ),
      localOnly,
    });
  } catch (error) {
    return c.json({ error: message(error) }, 400);
  }
});

g2oSwarm.post("/plan", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { suite?: string; goalIds?: string[] };
  try {
    const suite = getSuite(body.suite);
    const tasks = (body.goalIds ?? []).map((id) => suite.task(id)).filter((t) => t !== undefined);
    return c.json({ waves: suite.planWaves(tasks) });
  } catch (error) {
    return c.json({ error: message(error) }, 400);
  }
});

g2oSwarm.get("/runs", (c) => c.json({ runs: listRuns() }));

/** Each persona across every finished run (optionally one suite). */
g2oSwarm.get("/insights/personas", (c) =>
  c.json({ personas: personaStats(c.req.query("suite") || undefined) }),
);

/** Sessions of the most recent finished runs (optionally one suite). */
g2oSwarm.get("/insights/sessions", (c) =>
  c.json({ groups: sessionGroups(c.req.query("suite") || undefined) }),
);

g2oSwarm.post("/runs", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<RunConfig>;
  try {
    const run = startRun(body);
    return c.json({ id: run.id }, 202);
  } catch (error) {
    return c.json({ error: message(error) }, 400);
  }
});

const LONG_POLL_MS = 20_000;
const LONG_POLL_STEP_MS = 1_000;
const FLOW_POLL_STEP_MS = 300;

/**
 * With `?after=<updatedAt>`, waits (up to 20 s) until a running run has a newer
 * update, so the client can follow a run without polling on a timer.
 */
g2oSwarm.get("/runs/:id", async (c) => {
  const id = c.req.param("id");
  const after = Number(c.req.query("after"));
  let run = loadRun(id);
  if (Number.isFinite(after)) {
    const deadline = Date.now() + LONG_POLL_MS;
    while (run && run.status === "running" && run.updatedAt <= after && Date.now() < deadline) {
      if (c.req.raw.signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, LONG_POLL_STEP_MS));
      run = loadRun(id);
    }
  }
  return run ? c.json(withCurrentPersonas(run)) : c.json({ error: "Run not found" }, 404);
});

/**
 * The run's TNT-LLM Session flow, if analyzed, and the state of any analysis
 * in progress. With `?after=<updatedAt>`, waits (up to 20 s) while a running
 * analysis has no newer progress, so the client follows it by long polling.
 */
g2oSwarm.get("/runs/:id/flow", async (c) => {
  const id = c.req.param("id");
  const after = Number(c.req.query("after"));
  let status = flowStatus(id);
  if (Number.isFinite(after)) {
    const deadline = Date.now() + LONG_POLL_MS;
    while (status.state === "running" && status.updatedAt <= after && Date.now() < deadline) {
      if (c.req.raw.signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, FLOW_POLL_STEP_MS));
      status = flowStatus(id);
    }
  }
  return c.json({ status, report: loadFlow(id) });
});

/** Starts (or re-runs) the TNT-LLM analysis of a finished run. */
g2oSwarm.post("/runs/:id/flow", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as FlowRequest;
  try {
    const status = startFlow(c.req.param("id"), {
      model: typeof body.model === "string" ? body.model : undefined,
      batchSize: Number.isInteger(body.batchSize) ? body.batchSize : undefined,
      llmLabelLimit: Number.isInteger(body.llmLabelLimit) ? body.llmLabelLimit : undefined,
    });
    return c.json({ status }, 202);
  } catch (error) {
    return c.json({ error: message(error) }, 400);
  }
});

/** Judges a finished run's sessions again with another model, as a new run. */
g2oSwarm.post("/runs/:id/rescore", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { judgeModel?: unknown };
  try {
    const run = rejudgeRun(c.req.param("id"), typeof body.judgeModel === "string" ? body.judgeModel : "");
    return c.json({ id: run.id }, 202);
  } catch (error) {
    return c.json({ error: message(error) }, 400);
  }
});

g2oSwarm.post("/runs/:id/stop", (c) => c.json({ stopping: stopRun(c.req.param("id")) }));

export default g2oSwarm;
