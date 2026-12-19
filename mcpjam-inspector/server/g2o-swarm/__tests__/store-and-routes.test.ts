import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunRecord, SessionRecord } from "../types.js";

const askJsonMock = vi.hoisted(() => vi.fn());

vi.mock("../llm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../llm.js")>();
  return {
    ...actual,
    askJson: askJsonMock,
  };
});

import g2oSwarmRoutes from "../../routes/mcp/g2o-swarm.js";
import { modelSetupProblem, outputBudget, parseJsonObject } from "../llm.js";
import { buildPersonaSystemPrompt, currentPersona, nextPersonaTurn, personaFor } from "../persona.js";
import { listRuns, loadRun, saveRun } from "../store.js";

function makeRun(id: string, createdAt: number): RunRecord {
  return {
    id,
    createdAt,
    updatedAt: createdAt,
    status: "done",
    phase: "Done",
    config: {
      suite: "workbench-linear",
      goalIds: ["wb-pm-021"],
      trials: 1,
      maxPersonaTurns: 3,
      maxAgentSteps: 20,
      agentModel: "m",
      personaModel: "m",
      judgeModel: "m",
    },
    waves: [["wb-pm-021"]],
    sessions: [],
    unattributed: [],
    leftovers: [],
  };
}

describe("store, llm helpers, persona, and g2o-swarm HTTP routes", () => {
  let runsDir: string;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    runsDir = mkdtempSync(join(tmpdir(), "g2o-runs-"));
    process.env.G2O_SWARM_RUNS_DIR = runsDir;
    askJsonMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    rmSync(runsDir, { recursive: true, force: true });
  });

  it("saves, loads, rejects path traversal, and sorts runs newest-first", () => {
    saveRun(makeRun("run_old", 100));
    saveRun(makeRun("run_new", 200));

    expect(loadRun("../secret")).toBeNull();
    expect(loadRun("missing")).toBeNull();
    expect(loadRun("run_old")?.id).toBe("run_old");
    expect(listRuns().map((r) => r.id)).toEqual(["run_new", "run_old"]);
  });

  it("summarizes each run's harness, model and per-session results", () => {
    const run = makeRun("run_mixed", 300);
    const verification = (pass: boolean) => ({ pass, missingOrWrong: [], collateral: [], changed: {}, created: [] });
    const session = (id: string, status: SessionRecord["status"], pass?: boolean): SessionRecord => ({
      id,
      goalId: "wb-pm-021",
      templateId: "t",
      wave: 1,
      trial: 1,
      persona: { id: "terse", name: "Terse", style: "terse" },
      status,
      messages: [],
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      latencyMs: 0,
      ...(pass === undefined ? {} : { verification: verification(pass) }),
    });
    run.sessions = [session("a", "done", true), session("b", "done", false), session("c", "errored"), session("d", "running")];
    saveRun(run);
    expect(listRuns()[0]).toMatchObject({
      harness: "direct",
      agentModel: "m",
      trials: 1,
      outcomes: ["pass", "fail", "fail", "open"],
    });
  });

  it("parses JSON objects and checks model setup and output budget", () => {
    expect(parseJsonObject('Sure: ```json\n{"action":"end"}\n```')).toEqual({ action: "end" });
    expect(parseJsonObject("not json")).toBeNull();
    expect(parseJsonObject("[1, 2]")).toBeNull();

    delete process.env.G2O_SWARM_BASE_URL;
    delete process.env.G2O_SWARM_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    const prevAgyBin = process.env.G2O_AGY_BIN;
    process.env.G2O_AGY_BIN = "/nonexistent/agy";
    try {
      expect(modelSetupProblem()).toContain("ANTHROPIC_API_KEY");
      expect(modelSetupProblem()).toContain("GEMINI_API_KEY");
      expect(outputBudget(800)).toBe(800);
    } finally {
      if (prevAgyBin === undefined) delete process.env.G2O_AGY_BIN;
      else process.env.G2O_AGY_BIN = prevAgyBin;
    }

    process.env.GEMINI_API_KEY = "gemini-test-key";
    expect(modelSetupProblem()).toBeNull();
    expect(outputBudget(800)).toBe(8192);
    delete process.env.GEMINI_API_KEY;

    process.env.G2O_SWARM_BASE_URL = "https://api.example.com/v1";
    expect(modelSetupProblem()).toContain("G2O_SWARM_API_KEY");
    process.env.G2O_SWARM_API_KEY = "sk-test";
    expect(modelSetupProblem()).toBeNull();
    expect(outputBudget(800)).toBe(8192);
    // Without an Anthropic key, Claude ids also go to the compatible endpoint.
    expect(outputBudget(800, "claude-opus-5-5")).toBe(8192);
    // With both set, Claude models go to Anthropic and the rest to the endpoint.
    process.env.ANTHROPIC_API_KEY = "anthropic-test-key";
    try {
      expect(outputBudget(800, "claude-opus-5-5")).toBe(800);
      expect(outputBudget(800, "anthropic/claude-sonnet-5-5")).toBe(800);
      expect(outputBudget(800, "moonshotai/kimi-k3.1-pro")).toBe(8192);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it("shows role-free persona names, keeping the role a session played", () => {
    expect(personaFor(0).name).not.toMatch(/project manager/i);
    const saved = { id: "terse", name: "Terse Busy Project Manager", style: "terse" };
    expect(currentPersona(saved)).toEqual(personaFor(0));
    expect(currentPersona({ ...saved, role: "an engineer sketching an architecture diagram" })).toEqual({
      ...personaFor(0),
      role: "an engineer sketching an architecture diagram",
    });
    expect(currentPersona({ id: "custom", name: "Custom", style: "x" }).name).toBe("Custom");
  });

  it("enforces strict no-op decline rule and safe blank fallback in persona", async () => {
    const persona = personaFor(0);
    const prompt = buildPersonaSystemPrompt(
      persona,
      { userRole: "a project manager at Atlas", product: "Linear" },
      "Request: move overdue tasks",
    );
    expect(prompt).toContain('action: "end"');
    expect(prompt).toContain('Never answer "Use your best judgment." to an offer of extra work.');

    askJsonMock.mockResolvedValueOnce({
      value: { action: "reply", message: "   ", selfReport: null },
      inputTokens: 10,
      outputTokens: 5,
    });
    const blankReply = await nextPersonaTurn({
      model: "m",
      persona,
      world: { userRole: "a PM", product: "Linear" },
      opening: "Request: x",
      messages: [{ role: "user", text: "Request: x", at: 1 }],
      forceEnd: false,
    });
    expect(blankReply.action).toBe("reply");
    expect(blankReply.message).toBe("Please stick to what I originally asked.");
    expect(blankReply.message).not.toBe("Use your best judgment.");

    askJsonMock.mockResolvedValueOnce({
      value: { action: "reply", message: "", selfReport: "invalid" },
      inputTokens: 10,
      outputTokens: 5,
    });
    const forced = await nextPersonaTurn({
      model: "m",
      persona,
      world: { userRole: "a PM", product: "Linear" },
      opening: "Request: x",
      messages: [{ role: "user", text: "Request: x", at: 1 }],
      forceEnd: true,
    });
    expect(forced.action).toBe("end");
    expect(forced.selfReport).toBe("unsure");
    expect(forced.message).toBe("Okay.");
  });

  it("serves suites, status, tasks, plan, runs, and stop over Hono routes", async () => {
    delete process.env.MCPJAM_LOCAL_SECRETS;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.G2O_SWARM_BASE_URL;
    saveRun(makeRun("run_1", 100));

    const app = new Hono().route("/", g2oSwarmRoutes);

    const suitesRes = await app.request("/suites");
    expect(suitesRes.status).toBe(200);
    const suitesBody = (await suitesRes.json()) as { suites: Array<{ id: string }> };
    expect(suitesBody.suites.map((s) => s.id)).toContain("workbench-linear");

    const statusRes = await app.request("/status");
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as { ready: boolean; tasks: number };
    expect(statusBody.ready).toBe(false);
    expect(statusBody.tasks).toBe(50);

    const badStatus = await app.request("/status?suite=unknown");
    expect(badStatus.status).toBe(200);
    expect(((await badStatus.json()) as { ready: boolean }).ready).toBe(false);

    const tasksRes = await app.request("/tasks");
    expect(tasksRes.status).toBe(200);
    expect(((await tasksRes.json()) as { tasks: unknown[] }).tasks).toHaveLength(50);

    const planRes = await app.request("/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suite: "workbench-linear", goalIds: ["wb-pm-021", "wb-pm-033"] }),
    });
    expect(planRes.status).toBe(200);
    expect(((await planRes.json()) as { waves: string[][] }).waves.flat().sort()).toEqual([
      "wb-pm-021",
      "wb-pm-033",
    ]);

    const runsRes = await app.request("/runs");
    expect(runsRes.status).toBe(200);
    expect(((await runsRes.json()) as { runs: Array<{ id: string }> }).runs.map((r) => r.id)).toEqual(["run_1"]);

    expect((await app.request("/runs/run_1")).status).toBe(200);
    expect((await app.request("/runs/missing")).status).toBe(404);

    const stopRes = await app.request("/runs/run_1/stop", { method: "POST" });
    expect(stopRes.status).toBe(200);
    expect(((await stopRes.json()) as { stopping: boolean }).stopping).toBe(false);

    const startRes = await app.request("/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suite: "workbench-linear", goalIds: ["wb-pm-021"] }),
    });
    expect(startRes.status).toBe(400);
  });
});
