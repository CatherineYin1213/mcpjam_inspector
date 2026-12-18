import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentTraceEventSchema } from "../../../../shared/agent-session-trace.js";
import type { SuiteSession } from "../../../g2o-swarm/suite.js";
import type { G2OTask } from "../../../g2o-swarm/types.js";
import { inFixture, initialize, recover, runBatch } from "../batch.js";
import { runAgent, traceOf, type Trial } from "../execute.js";
import { checkAnswer, gradeTrial } from "../grade.js";
import { parsePlan } from "../plan.js";

vi.mock("../../local-host-driver.js", () => ({
  localHostSetupProblem: () => null,
}));
vi.mock("../execute.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../execute.js")>()),
  runAgent: vi.fn(),
}));

function sample(suite = "litsearch-arxiv") {
  const p = parsePlan([
    "--suite",
    suite,
    "--model",
    "demo",
    "--limit",
    "1",
    "--allow-writes",
  ]);
  if (p.kind !== "plan") throw new Error("sample plan required");
  return p;
}

function session(log: string[] = []): SuiteSession {
  return {
    async prepare() {
      log.push("prepare");
    },
    async tools() {
      return {};
    },
    writtenKeys() {
      return [];
    },
    async verifyWave() {
      log.push("verify");
      return {
        unattributed: [],
        verifications: [
          {
            pass: true,
            missingOrWrong: [],
            collateral: [],
            changed: {},
            created: [],
          },
        ],
      };
    },
    async reset() {
      log.push("reset");
      return [];
    },
    async close() {
      log.push("close");
    },
  };
}
function trial(task: G2OTask): Trial {
  return {
    goal: task.goal_id,
    trial: 1,
    runId: "fixture",
    config: { model: "demo", reasoning_effort: "medium" },
    events: [],
    answer: "1. Other title",
    calls: [
      {
        name: "search_papers",
        args: {},
        ok: true,
        resultPreview: "one paper",
        ms: 3,
        wroteKeys: [],
      },
    ],
    result: {
      id: "test",
      caseId: task.goal_id,
      caseTitle: task.goal_id,
      prompt: "find papers",
      polarity: "positive",
      harnessId: "codex",
      model: "demo",
      trial: 1,
      status: "done",
      passed: true,
      reasons: [],
      predicateResults: [],
      assistantText: "fixture",
      toolCalls: [],
      turns: 1,
      costUsd: null,
      permissions: { requested: 0, allowed: 0, rejected: 0, cancelled: 0 },
      usage: {
        inputTokens: 12,
        outputTokens: 4,
        cachedReadTokens: 20,
        totalTokens: 36,
      },
      latencyMs: 1000,
    },
  };
}

it("keeps the final reply, tool evidence and actual model while excluding private thought chunks", () => {
  const events = [
    { type: "user_message", text: "question" },
    { type: "agent_message_chunk", text: "I will check." },
    { type: "agent_thought_chunk", text: "private" },
    { type: "tool_call", toolCallId: "one", title: "tool", rawInput: { q: 1 } },
    {
      type: "tool_call_update",
      toolCallId: "one",
      rawOutput: { ok: true },
      status: "completed",
    },
    { type: "agent_message_chunk", text: "final " },
    { type: "agent_message_chunk", text: "answer" },
    { type: "usage", model: "reported", used: 1, size: 10 },
  ].map((event, n) =>
    AgentTraceEventSchema.parse({
      sessionId: "session",
      seq: n + 1,
      at: n,
      ...event,
    }),
  );
  const value = traceOf(events);
  expect(value.answer).toBe("final answer");
  expect(value.config.reportedModel).toBe("reported");
  expect(JSON.stringify(value.events)).not.toContain("private");
  expect(value.events).toContainEqual(
    expect.objectContaining({ rawOutput: { ok: true } }),
  );
});

it("checks rank, references and exact replies before requesting a semantic decision", () => {
  const [base] = sample().goals;
  const task: G2OTask = {
    ...base,
    ground_truth: {
      kind: "set",
      items: [{ title: "One Title", title_norm: "one title" }],
    },
  };
  const grade = (answer: string) => checkAnswer(task, answer).verdict;
  expect(grade("1. [One Title](url) — arXiv: 1234.9999")).toBe("pass");
  expect(grade("1. Another title\n2. B\n3. C\n4. D\n5. E\n6. One Title")).toBe(
    "fail",
  );
  expect(grade("One Title in discussion\n1. Some other paper")).toBe("review");
  expect(grade("2. One Title")).toBe("review");
  const fact: G2OTask = {
    ...base,
    ground_truth: { kind: "exact", answer: "four days" },
  };
  expect(checkAnswer(fact, "Final answer: **Four days**").verdict).toBe("pass");
  expect(checkAnswer(fact, "4 days").verdict).toBe("review");
  const question: G2OTask = {
    ...base,
    ground_truth: {
      kind: "exact",
      fields: { pmid: "1234", final_decision: "yes" },
    },
  };
  expect(checkAnswer(question, "PMID 1234. Decision: yes").verdict).toBe(
    "pass",
  );
  expect(checkAnswer(question, "PMID 12345. Decision: yes").verdict).toBe(
    "fail",
  );
});

it("separates service errors, no calls, mismatched configurations and incorrect replies", async () => {
  const p = sample();
  const [t] = p.goals;
  const data = trial(t);
  const grade = (args: Partial<Trial>) =>
    gradeTrial(p, t, session(), { ...data, ...args });
  expect((await grade({})).verdict).toBe("fail");
  expect((await grade({ calls: [] })).verdict).toBe("fail");
  expect(
    (await grade({ calls: [], answer: "no tools available" })).verdict,
  ).toBe("infra");
  expect(
    (await grade({ config: { ...data.config, reportedModel: "other" } }))
      .verdict,
  ).toBe("infra");
  expect(
    (await grade({ config: { ...data.config, reasoning_effort: "low" } }))
      .verdict,
  ).toBe("infra");
  expect(
    (
      await grade({
        calls: [
          { ...data.calls[0], resultPreview: "free MCP rate limit exceeded" },
        ],
      })
    ).verdict,
  ).toBe("infra");
  expect(
    (
      await grade({
        calls: [
          {
            ...data.calls[0],
            resultPreview: "Paper about HTTP 429 rate limits",
          },
        ],
      })
    ).verdict,
  ).toBe("fail");
  expect((await grade({ answer: "Unranked reply" })).verdict).toBe("review");
});

it("checks real state before resetting and never grades an unconfirmed reset", async () => {
  const p = sample("workbench-linear");
  const [t] = p.goals;
  const events: string[] = [];
  const env = session(events);
  const run = () => gradeTrial(p, t, env, trial(t));
  expect((await inFixture(env, run)).verdict).toBe("pass");
  expect(events).toEqual(["prepare", "verify", "reset", "close"]);
  const unexpected = trial(t);
  unexpected.calls[0].wroteKeys = ["OTHER-1"];
  expect(t.type).toBe("negative_noop");
  expect((await gradeTrial(p, t, env, unexpected)).verdict).toBe("fail");
  env.reset = async () => ["issue"];
  await expect(inFixture(env, run)).rejects.toThrow(/unresolved/);
  events.length = 0;
  await expect(
    inFixture(session(events), async () => {
      throw new Error("test error");
    }),
  ).rejects.toThrow("test error");
  expect(events).toEqual(["prepare", "reset", "close"]);
});

describe("batch receipts", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "g2o-tests-"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
    vi.resetAllMocks();
  });
  const signal = () => new AbortController().signal;
  it("resumes without rerunning a score after losing summary.json", async () => {
    const p = { ...sample(), out: join(root, "out") };
    const previous = process.env.LOCAL_EVALS_DIR;
    p.suite = { ...p.suite, readiness: () => [], open: async () => session() };
    vi.mocked(runAgent).mockResolvedValue(trial(p.goals[0]));
    const result = await runBatch(p, vi.fn(), signal());
    expect(result).toMatchObject({
      passed: 0,
      scored: 1,
      reportedAgentTokens: 36,
    });
    expect(existsSync(join(p.out, result.rows[0].folder, "trace.json"))).toBe(
      true,
    );
    rmSync(join(p.out, "summary.json"));
    const restored = await runBatch({ ...p, resume: true }, vi.fn(), signal());
    expect(restored).toEqual(result);
    expect(vi.mocked(runAgent)).toHaveBeenCalledTimes(1);
    expect(process.env.LOCAL_EVALS_DIR).toBe(previous);
  });
  it("counts unscored attempts separately, saves failures and allows a read-only retry", async () => {
    const p = { ...sample(), out: join(root, "out") };
    p.suite = { ...p.suite, readiness: () => [], open: async () => session() };
    vi.mocked(runAgent)
      .mockRejectedValueOnce(new Error("sensitive provider response"))
      .mockResolvedValue(trial(p.goals[0]));
    await expect(runBatch(p, vi.fn(), signal())).rejects.toThrow(
      /Infrastructure/,
    );
    expect(readFileSync(join(p.out, "summary.json"), "utf8")).not.toContain(
      "sensitive",
    );
    expect(existsSync(join(p.out, "run.lock"))).toBe(false);
    const result = await runBatch({ ...p, resume: true }, vi.fn(), signal());
    expect(result).toMatchObject({
      scored: 1,
      infrastructure: 1,
      reportedAgentTokens: 36,
      attemptsWithoutTotal: 1,
    });
    expect(
      readdirSync(p.out).filter((f) => f.startsWith("attempt-")),
    ).toHaveLength(2);
  });
  it("withholds a grade if the post-reset snapshot still differs", async () => {
    vi.stubEnv("HOME", root);
    vi.stubEnv("USERPROFILE", root);
    const p = {
      ...sample("workbench-jira"),
      out: join(root, "out"),
      trials: 2,
    };
    const env = session();
    const checked = env.verifyWave;
    env.verifyWave = async (items, opts) =>
      items.length
        ? checked(items, opts)
        : { verifications: [], unattributed: ["WB-1"] };
    p.suite = { ...p.suite, readiness: () => [], open: async () => env };
    vi.mocked(runAgent).mockResolvedValue(trial(p.goals[0]));
    await expect(runBatch(p, vi.fn(), signal())).rejects.toThrow(
      /Reset unconfirmed/,
    );
    const summary = JSON.parse(
      readFileSync(join(p.out, "summary.json"), "utf8"),
    );
    expect(summary).toMatchObject({
      scored: 0,
      infrastructure: 1,
      rows: [{ reset: "unconfirmed" }],
    });
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(() => recover(p, p.out)).toThrow(/Reset unconfirmed/);
  });
  it("drains the active trial on interrupt and resumes only unfinished sessions", async () => {
    const p = { ...sample(), out: join(root, "out"), trials: 2 };
    const stop = new AbortController();
    const events: string[] = [];
    p.suite = {
      ...p.suite,
      readiness: () => [],
      open: async () => session(events),
    };
    vi.mocked(runAgent).mockImplementation(async () => {
      stop.abort(new Error("paused"));
      return trial(p.goals[0]);
    });
    await expect(runBatch(p, vi.fn(), stop.signal)).rejects.toThrow("paused");
    expect(events).toEqual(["prepare", "reset", "close"]);
    expect(recover(p, p.out)).toHaveLength(1);
    const result = await runBatch({ ...p, resume: true }, vi.fn(), signal());
    expect(result.scored).toBe(2);
    expect(runAgent).toHaveBeenCalledTimes(2);
  });
  it("rejects interrupted writes until the test fixture has been inspected", () => {
    const p = { ...sample("workbench-jira"), out: join(root, "out") };
    initialize(p);
    const folder = "attempt-sample";
    const id = {
      folder,
      goal: p.goals[0].goal_id,
      trial: 1,
      startedAt: new Date().toISOString(),
    };
    mkdirSync(join(p.out, folder));
    writeFileSync(join(p.out, folder, "attempt.json"), JSON.stringify(id));
    expect(() => recover(p, p.out)).toThrow(/Reset unconfirmed/);
  });
});
