import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import g2oSwarmRoutes from "../../routes/mcp/g2o-swarm.js";
import { flowStatus, loadFlow, startFlow } from "../flow/store.js";
import type { AskJson } from "../flow/types.js";
import { saveRun } from "../store.js";
import type { RunRecord } from "../types.js";

function makeRun(id: string, status: RunRecord["status"] = "done"): RunRecord {
  return {
    id,
    createdAt: 1,
    updatedAt: 1,
    status,
    phase: "Done",
    config: {
      suite: "web-search-exa",
      goalIds: ["g"],
      trials: 1,
      maxPersonaTurns: 3,
      maxAgentSteps: 5,
      agentModel: "m",
      personaModel: "m",
      judgeModel: "m",
    },
    waves: [],
    sessions: [
      {
        id: "g-t1",
        goalId: "g",
        templateId: "simpleqa",
        wave: 1,
        trial: 1,
        persona: { id: "terse", name: "Terse", style: "terse" },
        status: "done",
        messages: [
          { role: "user", text: "Q", at: 1 },
          { role: "assistant", text: "A", at: 2 },
          { role: "user", text: "Works.", at: 3 },
        ],
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0 },
        latencyMs: 1,
        verification: { pass: false, missingOrWrong: ["wrong"], collateral: [], changed: {}, created: [] },
      },
    ],
    unattributed: [],
    leftovers: [],
  };
}

const ask: AskJson = async ({ system }) => {
  const usage = { inputTokens: 0, outputTokens: 0 };
  if (system.startsWith("You summarize")) return { value: { goal: "g", behavior: "b", outcome: "wrong" }, ...usage };
  if (system.startsWith("You read")) return { value: { sentiment: "ok", quote: "Works.", basis: "explicit", tone: "positive" }, ...usage };
  if (system.includes("build a taxonomy")) return { value: { categories: [{ name: "Only One", description: "d", tone: "positive" }] }, ...usage };
  if (system.startsWith("Assign each")) return { value: { labels: [{ i: 1, category: "Only One" }] }, ...usage };
  return { value: { mood: "Relieved", tone: "positive", reason: "r" }, ...usage };
};

describe("Session-flow store and routes", () => {
  let dir: string;
  const app = new Hono().route("/", g2oSwarmRoutes);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "g2o-flow-"));
    process.env.G2O_SWARM_RUNS_DIR = dir;
  });
  afterEach(() => {
    delete process.env.G2O_SWARM_RUNS_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("runs an analysis in the background and serves it", async () => {
    saveRun(makeRun("r1"));
    expect(flowStatus("r1")).toEqual({ state: "idle" });
    expect(startFlow("r1", {}, ask).state).toBe("running");
    await expect.poll(() => flowStatus("r1").state).toBe("done");
    expect(loadFlow("r1")?.metrics.positiveOnFailed).toBe(1);
    const res = await app.request("/runs/r1/flow");
    const body = (await res.json()) as { status: { state: string }; report: { runId: string } };
    expect(body.status.state).toBe("done");
    expect(body.report.runId).toBe("r1");
  });

  it("refuses unknown and unfinished runs", async () => {
    saveRun(makeRun("busy", "running"));
    expect(() => startFlow("nope", {}, ask)).toThrow("Run not found");
    expect(() => startFlow("busy", {}, ask)).toThrow("Wait for the run");
    const res = await app.request("/runs/nope/flow", { method: "POST", body: "{}" });
    expect(res.status).toBe(400);
  });

  it("records a failed analysis", async () => {
    saveRun(makeRun("r2"));
    startFlow("r2", {}, async () => {
      throw new Error("down");
    });
    await expect.poll(() => flowStatus("r2").state).toBe("error");
    expect(loadFlow("r2")).toBeNull();
  });
});
