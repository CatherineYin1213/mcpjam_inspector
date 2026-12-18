import { fileURLToPath } from "node:url";
import { tool } from "ai";
import { z } from "zod/v4";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAgentTurn } from "../agent.js";
import { checkAntigravity, openAntigravitySession } from "../antigravity.js";
import { checkCodex, openCodexSession } from "../codex.js";
import { judgeSession } from "../judge.js";
import { modelSetupProblem } from "../llm.js";
import { nextPersonaTurn } from "../persona.js";
import { saveRun } from "../store.js";
import { getSuite } from "../suites.js";
import type { SuiteSession } from "../suite.js";
import { defaultConfig, startRun, stopRun } from "../runner.js";

vi.mock("../codex.js", () => ({
  checkCodex: vi.fn(),
  openCodexSession: vi.fn(),
}));
vi.mock("../antigravity.js", () => ({
  ANTIGRAVITY_DEFAULT_MODEL: "gemini-4-neon",
  ANTIGRAVITY_THOUGHT_LEVELS: ["low", "medium", "high", "xhigh"],
  checkAntigravity: vi.fn(),
  openAntigravitySession: vi.fn(),
}));
vi.mock("../agent.js", () => ({ runAgentTurn: vi.fn() }));
vi.mock("../store.js", () => ({ saveRun: vi.fn() }));
vi.mock("../persona.js", async (load) => ({
  ...(await load<typeof import("../persona.js")>()),
  nextPersonaTurn: vi.fn(),
}));
vi.mock("../llm.js", () => ({
  DEFAULT_MODEL: "api-model",
  modelSetupProblem: vi.fn(() => null),
  askJson: async () => ({ value: { summary: "Complete" } }),
}));
vi.mock("../judge.js", () => ({
  judgeSession: vi.fn(),
  goalVerdict: () => "passed",
}));

const suite = getSuite("workbench-linear");
const config = {
  suite: suite.info.id,
  goalIds: ["wb-pm-033"],
  harness: "codex" as const,
  agentModel: "openai/gpt-6.1-terra",
};
const usage = { inputTokens: 12, outputTokens: 4 };
const turn = vi.fn(async () => ({ text: "Updated the issues.", usage }));
const close = vi.fn(async () => undefined);
const reset = vi.fn(async () => []);
const verifyWave = vi.fn<SuiteSession["verifyWave"]>(async () => ({
  verifications: [
    {
      pass: true,
      missingOrWrong: [],
      collateral: [],
      changed: {},
      created: [],
    },
  ],
  unattributed: [],
}));

beforeEach(() => {
  vi.mocked(modelSetupProblem).mockReturnValue(null);
  vi.stubEnv(
    "G2O_BENCH_DIR",
    fileURLToPath(
      new URL("../../../../examples/evals/g2o-bench", import.meta.url),
    ),
  );
  vi.spyOn(suite, "readiness").mockReturnValue([]);
  vi.spyOn(suite, "open").mockResolvedValue({
    tools: async () => ({}),
    prepare: async () => undefined,
    writtenKeys: () => [],
    verifyWave,
    reset,
    close: async () => undefined,
  });
  vi.mocked(openCodexSession).mockResolvedValue({ turn, close });
  vi.mocked(openAntigravitySession).mockResolvedValue({ turn, close });
  vi.mocked(nextPersonaTurn).mockResolvedValue({
    action: "end",
    message: "Thanks",
    selfReport: "satisfied",
    usage,
  });
});

afterEach(() => {
  vi.mocked(saveRun).mockReset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("G2O agent selection", () => {
  it("persists the running session before the first agent reply", async () => {
    let savedStatus: string | undefined;
    let statusAtTurnStart: string | undefined;
    vi.mocked(saveRun).mockImplementation((run) => {
      savedStatus = run.sessions[0]?.status;
    });
    turn.mockImplementationOnce(async () => {
      statusAtTurnStart = savedStatus;
      return { text: "Done", usage };
    });
    const run = startRun(config);
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(statusAtTurnStart).toBe("running");
    expect(savedStatus).toBe("done");
    // The session records who the simulated user played, so the UI matches the prompt.
    expect(run.sessions[0].persona).toMatchObject({ id: "terse", role: suite.info.userRole });
  });

  it("runs a deterministic Codex turn with only Codex credentials", async () => {
    vi.mocked(modelSetupProblem).mockReturnValue("Missing API model");
    const run = startRun({ ...config, maxPersonaTurns: 0, skipJudgeAndClassifier: true });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(checkCodex).toHaveBeenCalledOnce();
    expect(turn).toHaveBeenCalledOnce();
    expect(verifyWave).toHaveBeenCalledOnce();
    expect(nextPersonaTurn).not.toHaveBeenCalled();
    expect(judgeSession).not.toHaveBeenCalled();
  });

  it("keeps the model check for direct turns, follow-ups and judging", () => {
    vi.mocked(modelSetupProblem).mockReturnValue("Missing API model");
    const single = { ...config, maxPersonaTurns: 0, skipJudgeAndClassifier: true };
    expect(() => startRun({ ...single, harness: "direct" })).toThrow("Missing API model");
    expect(() => startRun({ ...single, maxPersonaTurns: 1 })).toThrow("Missing API model");
    expect(() => startRun({ ...single, skipJudgeAndClassifier: false })).toThrow("Missing API model");
    vi.mocked(suite.readiness).mockReturnValue(["Missing suite setup"]);
    expect(() => startRun(single)).toThrow("Missing suite setup");
  });

  it("retains the direct API path for callers without a harness", async () => {
    vi.mocked(runAgentTurn).mockResolvedValue({
      text: "Done",
      usage,
      responseMessages: [],
      toolCalls: [],
    });
    const run = startRun({ suite: config.suite, goalIds: [...config.goalIds] });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(run.config.harness).toBe("direct");
    expect(runAgentTurn).toHaveBeenCalledOnce();
    expect(checkCodex).not.toHaveBeenCalled();
  });

  it("keeps a single Codex thread for follow-ups and grades its writes", async () => {
    vi.mocked(nextPersonaTurn).mockResolvedValueOnce({
      action: "reply",
      message: "Which ones?",
      selfReport: null,
      usage,
    });
    vi.mocked(openCodexSession).mockImplementationOnce(async ({ calls }) => {
      calls.push({
        name: "update_issue",
        args: {},
        ok: true,
        ms: 1,
        resultPreview: "Done",
        wroteKeys: ["G2O-120"],
      });
      return { turn, close };
    });
    const run = startRun(config);
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(run.config).toMatchObject({
      harness: "codex",
      reasoningEffort: "medium",
      agentModel: "gpt-6.1-terra",
      personaModel: "api-model",
      judgeModel: "api-model",
    });
    expect(runAgentTurn).not.toHaveBeenCalled();
    expect(openCodexSession).toHaveBeenCalledOnce();
    expect(turn).toHaveBeenNthCalledWith(2, "Which ones?", expect.any(Array));
    expect(run.sessions[0]?.usage).toEqual({
      inputTokens: 24,
      outputTokens: 8,
    });
    expect(verifyWave).toHaveBeenCalledOnce();
    expect(verifyWave.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ wroteKeys: new Set(["G2O-120"]) }),
    ]);
    expect(close).toHaveBeenCalledBefore(reset);
  });

  it.each([
    [2.5, 2],
    [0, 1],
    [5, 5],
    [6, 5],
  ])("uses a whole trial count for %s trials per goal", (trials, expected) => {
    expect(defaultConfig({ ...config, trials }).trials).toBe(expected);
  });

  it("rejects invalid harnesses instead of silently changing the experiment", () => {
    expect(() => defaultConfig(JSON.parse('{"harness":"unknown"}'))).toThrow(
      /Direct API, Codex App Server, Antigravity, or Claude Code/,
    );
    expect(() => defaultConfig({ harness: "codex", agentModel: " " })).toThrow(
      /Codex model/,
    );
    expect(() => defaultConfig({ harness: "antigravity", agentModel: " " })).toThrow(
      /Antigravity model/,
    );
  });

  it("runs Antigravity with Gemini models, strips google/ prefix, and closes before reset", async () => {
    vi.mocked(openAntigravitySession).mockImplementationOnce(async ({ calls }) => {
      calls.push({
        name: "update_issue",
        args: {},
        ok: true,
        ms: 1,
        resultPreview: "Done",
        wroteKeys: ["G2O-201"],
      });
      return { turn, close };
    });
    const run = startRun({
      suite: config.suite,
      goalIds: [...config.goalIds],
      harness: "antigravity",
      agentModel: "google/gemini-4-hydrogen",
      thoughtLevel: "medium",
    });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(run.config).toMatchObject({
      harness: "antigravity",
      agentModel: "gemini-4-hydrogen",
      thoughtLevel: "medium",
      personaModel: "api-model",
      judgeModel: "api-model",
    });
    expect(checkAntigravity).toHaveBeenCalledWith("gemini-4-hydrogen", expect.any(AbortSignal));
    expect(openAntigravitySession).toHaveBeenCalledOnce();
    expect(verifyWave.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ wroteKeys: new Set(["G2O-201"]) }),
    ]);
    expect(close).toHaveBeenCalledBefore(reset);
  });

  it("does not open or reset a workspace when Antigravity preflight fails", async () => {
    vi.mocked(checkAntigravity).mockRejectedValueOnce(new Error("agy missing"));
    const run = startRun({
      suite: config.suite,
      goalIds: [...config.goalIds],
      harness: "antigravity",
    });
    await vi.waitFor(() => expect(run.status).toBe("errored"));
    expect(run.error).toBe("agy missing");
    expect(run.config.agentModel).toBe("gemini-4-neon");
    expect(suite.open).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("does not open or reset a workspace when Codex preflight fails", async () => {
    vi.mocked(checkCodex).mockRejectedValueOnce(new Error("Unavailable model"));
    const run = startRun(config);
    await vi.waitFor(() => expect(run.status).toBe("errored"));
    expect(run.error).toBe("Unavailable model");
    expect(suite.open).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("cancels in-flight Codex work, closes it and resets before admitting another run", async () => {
    vi.mocked(openCodexSession).mockImplementationOnce(async ({ signal }) => ({
      turn: () =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
      close,
    }));
    const run = startRun(config);
    await vi.waitFor(() => expect(openCodexSession).toHaveBeenCalled());
    expect(stopRun(run.id)).toBe(true);
    expect(() => startRun(config)).toThrow("already in progress");
    await vi.waitFor(() => expect(run.status).toBe("stopped"));
    expect(close).toHaveBeenCalledBefore(reset);
    expect(nextPersonaTurn).not.toHaveBeenCalled();
  });

  it("refreshes tools after prepare and prepareWave and uses session openingMessage", async () => {
    const lifecycle: string[] = [];
    const postWaveTool = tool({
      description: "refreshed tool",
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    });
    let phase = "initial";
    vi.spyOn(suite, "open").mockResolvedValueOnce({
      prepare: async () => {
        lifecycle.push("prepare");
        phase = "prepared";
      },
      prepareWave: async () => {
        lifecycle.push("prepareWave");
        phase = "wave";
      },
      tools: async () => {
        lifecycle.push(`tools:${phase}`);
        return phase === "wave" ? { postWaveTool } : {};
      },
      openingMessage: (task) => `Repo https://github.com/custom-org/repo for ${task.goal_id}`,
      writtenKeys: () => [],
      verifyWave,
      reset,
      close: async () => undefined,
    });
    vi.mocked(runAgentTurn).mockResolvedValueOnce({
      text: "Done",
      usage,
      responseMessages: [],
      toolCalls: [],
    });

    const run = startRun({ suite: config.suite, goalIds: [...config.goalIds] });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(lifecycle).toEqual(["prepare", "tools:prepared", "prepareWave", "tools:wave"]);
    expect(vi.mocked(runAgentTurn).mock.calls[0]?.[0].tools).toEqual({ postWaveTool });
    expect(vi.mocked(runAgentTurn).mock.calls[0]?.[0].history[0]).toEqual({
      role: "user",
      content: expect.stringContaining("https://github.com/custom-org/repo"),
    });
    expect(vi.mocked(nextPersonaTurn).mock.calls[0]?.[0].opening).toContain(
      "https://github.com/custom-org/repo",
    );
  });

  it("skips judgeSession and sentiment classifier when skipJudgeAndClassifier is enabled", async () => {
    vi.mocked(runAgentTurn).mockResolvedValueOnce({
      text: "Done",
      usage,
      responseMessages: [],
      toolCalls: [],
    });
    const run = startRun({
      suite: config.suite,
      goalIds: [...config.goalIds],
      skipJudgeAndClassifier: true,
    });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(judgeSession).not.toHaveBeenCalled();
    expect(run.sessions[0]?.signals?.outcome).toBe("completed");
    expect(run.sessions[0]?.signals?.sentiment).toBeUndefined();
    expect(run.report?.summary).toContain("LLM judge skipped");
    expect(run.report?.metrics.judgePassRate).toBeNull();
    expect(run.report?.goals[0]?.judgeErrors).toBe(0);
  });

  it("skips nextPersonaTurn on single-turn deterministic runs (maxPersonaTurns: 0)", async () => {
    vi.mocked(nextPersonaTurn).mockClear();
    vi.mocked(judgeSession).mockClear();
    vi.mocked(runAgentTurn).mockResolvedValueOnce({
      text: "Done",
      usage,
      responseMessages: [],
      toolCalls: [],
    });
    const run = startRun({
      suite: config.suite,
      goalIds: [...config.goalIds],
      maxPersonaTurns: 0,
      skipJudgeAndClassifier: true,
    });
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(nextPersonaTurn).not.toHaveBeenCalled();
    expect(judgeSession).not.toHaveBeenCalled();
    expect(run.sessions[0]?.endReason).toBe("max_turns");
  });
});
