import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Suite } from "../suite.js";
import type { G2OTask, RunRecord } from "../types.js";

process.env.G2O_SWARM_RUNS_DIR = mkdtempSync(join(tmpdir(), "g2o-runs-"));

const task: G2OTask = {
  goal_id: "g1",
  source: { benchmark: "test" },
  type: "read",
  turns: ["Question?"],
  ground_truth: { kind: "exact", answer: "a" },
};

/** A suite whose connection never opens, like a hung MCP server. */
const hangingSuite: Suite = {
  info: {
    id: "hang",
    label: "Hang",
    dataset: { id: "d", label: "D" },
    environment: { id: "e", label: "E" },
    product: "P",
    userRole: "u",
  },
  readiness: () => [],
  tasks: () => [task],
  task: (id) => (id === task.goal_id ? task : undefined),
  group: () => ({ id: "g", label: "G" }),
  planWaves: () => [[task.goal_id]],
  openingMessage: () => "Question?",
  agentSystemPrompt: "",
  open: () => new Promise(() => {}),
};

vi.mock("../suites.js", () => ({
  getSuite: () => hangingSuite,
  suiteIdOf: (config: { suite?: string }) => config.suite ?? "hang",
}));
vi.mock("../llm.js", () => ({ DEFAULT_MODEL: "m", modelSetupProblem: () => null }));

const { recoverInterruptedRuns, startRun, stopRun } = await import("../runner.js");
const { loadRun, saveRun } = await import("../store.js");

async function waitForStatus(id: string, status: RunRecord["status"]): Promise<RunRecord> {
  for (let i = 0; i < 50; i++) {
    const run = loadRun(id);
    if (run?.status === status) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`run ${id} never reached ${status}`);
}

describe("stopping a run", () => {
  it("stops a run stuck connecting and lets a new run start", async () => {
    const run = startRun({ suite: "hang", goalIds: ["g1"] });
    expect(() => startRun({ suite: "hang", goalIds: ["g1"] })).toThrow(/already in progress/);
    expect(stopRun(run.id)).toBe(true);
    const stopped = await waitForStatus(run.id, "stopped");
    expect(stopped.phase).toBe("Stopped");
    const next = await vi.waitFor(() => startRun({ suite: "hang", goalIds: ["g1"] }));
    stopRun(next.id);
    await waitForStatus(next.id, "stopped");
  });

  it("marks a run left by an earlier server process as stopped", () => {
    const orphan = startRunRecord("g2o_orphan_a");
    saveRun(orphan);
    expect(stopRun(orphan.id)).toBe(true);
    expect(loadRun(orphan.id)?.error).toMatch(/server stopped/);
    expect(stopRun("g2o_missing")).toBe(false);
  });

  it("recovers runs that were running when the server started", () => {
    saveRun(startRunRecord("g2o_orphan_b"));
    recoverInterruptedRuns();
    expect(loadRun("g2o_orphan_b")?.status).toBe("stopped");
  });
});

function startRunRecord(id: string): RunRecord {
  return {
    id,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: "running",
    phase: "Trial 1/1, wave 1/1",
    config: {
      suite: "hang",
      goalIds: ["g1"],
      trials: 1,
      maxPersonaTurns: 1,
      maxAgentSteps: 4,
      agentModel: "m",
      personaModel: "m",
      judgeModel: "m",
    },
    waves: [["g1"]],
    sessions: [],
    unattributed: [],
    leftovers: [],
  };
}
