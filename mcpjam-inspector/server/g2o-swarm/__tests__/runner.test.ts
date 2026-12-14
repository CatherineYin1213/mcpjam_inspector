import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAgentTurn } from "../agent.js";
import { checkCodex, openCodexSession } from "../codex.js";
import { nextPersonaTurn } from "../persona.js";
import { getSuite } from "../suites.js";
import type { SuiteSession } from "../suite.js";
import { defaultConfig, startRun, stopRun } from "../runner.js";

vi.mock("../codex.js", () => ({
  checkCodex: vi.fn(),
  openCodexSession: vi.fn(),
}));
vi.mock("../agent.js", () => ({ runAgentTurn: vi.fn() }));
vi.mock("../store.js", () => ({ saveRun: vi.fn() }));
vi.mock("../persona.js", async (load) => ({
  ...(await load<typeof import("../persona.js")>()),
  nextPersonaTurn: vi.fn(),
}));
vi.mock("../llm.js", () => ({
  DEFAULT_MODEL: "api-model",
  modelSetupProblem: () => null,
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
  vi.mocked(nextPersonaTurn).mockResolvedValue({
    action: "end",
    message: "Thanks",
    selfReport: "satisfied",
    usage,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("G2O agent selection", () => {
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

  it("rejects invalid harnesses instead of silently changing the experiment", () => {
    expect(() => defaultConfig(JSON.parse('{"harness":"unknown"}'))).toThrow(
      /Direct API or Codex/,
    );
    expect(() => defaultConfig({ harness: "codex", agentModel: " " })).toThrow(
      /Codex model/,
    );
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
});
