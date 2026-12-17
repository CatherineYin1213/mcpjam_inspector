/**
 * Local evaluation suite routes (`/api/mcp/local-evals/*`), local builds only.
 * Persists suites and runs on disk under `~/.mcpjam/local-evals/` and drives
 * connected MCP servers through local ACP coding-agent hosts.
 */
import { Hono } from "hono";
import {
  AGENT_CLI_IDS,
  type AgentCliId,
  type AgentMcpServer,
} from "../../../shared/agent-session-protocol.js";
import { detectAgentClis } from "../../utils/agent-sessions/agent-registry.js";
import { reportRouteFailure } from "../../utils/route-error-report.js";
import { probeLocalHostModels } from "../../local-evals/local-host-driver.js";
import {
  reconcileOrphanedLocalEvalRun,
  startLocalEvalLaunch,
  stopLocalEvalRun,
} from "../../local-evals/runner.js";
import {
  deleteLocalEvalRun,
  deleteLocalEvalSuite,
  listLocalEvalRuns,
  listLocalEvalSuites,
  loadLocalEvalRun,
  LocalEvalSuiteReadError,
  upsertLocalEvalSuite,
} from "../../local-evals/store.js";
import type {
  InlineLocalEvalSuite,
  LocalEvalCase,
  LocalEvalPermissionPolicy,
} from "../../local-evals/types.js";

const localEvals = new Hono();

localEvals.onError((error, c) => {
  if (!(error instanceof LocalEvalSuiteReadError)) throw error;
  reportRouteFailure("Failed to read local evaluation suites", error, {
    source: "mcp.local-evals.read-suites",
    hop: "mcpjam_internal",
  });
  return c.json({ error: error.message }, 500);
});

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

localEvals.get("/hosts", (c) => c.json({ hosts: detectAgentClis() }));

localEvals.get("/hosts/:cli/models", async (c) => {
  const cli = c.req.param("cli");
  if (!(AGENT_CLI_IDS as readonly string[]).includes(cli)) {
    return c.json({ error: `Unknown local harness: ${cli}` }, 400);
  }
  const result = await probeLocalHostModels(cli as AgentCliId);
  return c.json(result);
});

localEvals.get("/suites", (c) => c.json({ suites: listLocalEvalSuites() }));

localEvals.post("/suites", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    description?: string;
    serverNames?: string[];
    cases?: Array<Partial<LocalEvalCase>>;
  };
  // Updates replace the whole suite. An empty array explicitly removes all cases.
  const cases = body && !body.id && body.cases === undefined ? [] : body?.cases;
  if (!Array.isArray(cases)) {
    return c.json(
      { error: "Include the list of cases when saving a suite." },
      400,
    );
  }
  try {
    const suite = upsertLocalEvalSuite({
      id: body.id,
      name: body.name ?? "",
      description: body.description,
      serverNames: body.serverNames,
      cases,
    });
    return c.json({ suite });
  } catch (error) {
    if (error instanceof LocalEvalSuiteReadError) throw error;
    return c.json({ error: errorMessage(error) }, 400);
  }
});

localEvals.delete("/suites/:id", (c) => {
  const deleted = deleteLocalEvalSuite(c.req.param("id"));
  return deleted ? c.json({ deleted: true }) : c.json({ error: "Suite not found" }, 404);
});

localEvals.get("/runs", (c) => {
  const suiteId = c.req.query("suiteId")?.trim();
  const runs = listLocalEvalRuns().map((summary) => {
    if (summary.status !== "running") return summary;
    const full = loadLocalEvalRun(summary.id);
    if (!full) return summary;
    const reconciled = reconcileOrphanedLocalEvalRun(full);
    return reconciled.status === summary.status
      ? summary
      : {
          ...summary,
          status: reconciled.status,
          phase: reconciled.phase,
          updatedAt: reconciled.updatedAt,
          summaries: reconciled.summaries,
        };
  });
  return c.json({
    runs: suiteId ? runs.filter((run) => run.suiteId === suiteId) : runs,
  });
});

localEvals.post("/runs", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    suiteId?: string;
    inlineSuite?: InlineLocalEvalSuite;
    harnesses?: AgentCliId[];
    mcpServers?: AgentMcpServer[];
    serverNames?: string[];
    trials?: number;
    permissionPolicy?: LocalEvalPermissionPolicy;
    modelOverrides?: Partial<Record<AgentCliId, string>>;
  };
  try {
    const { launchGroupId, runs } = startLocalEvalLaunch({
      suiteId: body.suiteId,
      inlineSuite: body.inlineSuite,
      harnesses: body.harnesses ?? [],
      mcpServers: Array.isArray(body.mcpServers) ? body.mcpServers : [],
      serverNames: Array.isArray(body.serverNames) ? body.serverNames : [],
      trials: body.trials,
      permissionPolicy: body.permissionPolicy,
      modelOverrides: body.modelOverrides,
    });
    return c.json(
      {
        id: runs[0]?.id ?? "",
        ids: runs.map((run) => run.id),
        launchGroupId,
      },
      202,
    );
  } catch (error) {
    if (error instanceof LocalEvalSuiteReadError) throw error;
    return c.json({ error: errorMessage(error) }, 400);
  }
});

const LONG_POLL_MS = 20_000;
const LONG_POLL_STEP_MS = 1_000;

localEvals.get("/runs/:id", async (c) => {
  const id = c.req.param("id");
  const after = Number(c.req.query("after"));
  let run = loadLocalEvalRun(id);
  if (run) run = reconcileOrphanedLocalEvalRun(run);
  if (Number.isFinite(after)) {
    const deadline = Date.now() + LONG_POLL_MS;
    while (run && run.status === "running" && run.updatedAt <= after && Date.now() < deadline) {
      if (c.req.raw.signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, LONG_POLL_STEP_MS));
      run = loadLocalEvalRun(id);
      if (run) run = reconcileOrphanedLocalEvalRun(run);
    }
  }
  return run ? c.json(run) : c.json({ error: "Run not found" }, 404);
});

localEvals.post("/runs/:id/stop", (c) =>
  c.json({ stopping: stopLocalEvalRun(c.req.param("id")) }),
);

localEvals.delete("/runs/:id", (c) => {
  const id = c.req.param("id");
  stopLocalEvalRun(id);
  const deleted = deleteLocalEvalRun(id);
  return deleted ? c.json({ deleted: true }) : c.json({ error: "Run not found" }, 404);
});

export default localEvals;
