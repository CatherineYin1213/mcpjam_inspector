import { describe, it, expect } from "vitest";
import { SWARM_FINDING_DISPOSITION_LABELS } from "@mcpjam/sdk/contract";
import { goalVerdict } from "../judge.js";
import { buildReport } from "../report.js";
import { behaviorTags, groundTruthOutcome, primaryBehavior } from "../signals.js";
import type { G2OTask, RunRecord, SessionRecord, StateDiffTruth, ToolCallRecord } from "../types.js";

function call(name: string, args: unknown = {}, ok = true): ToolCallRecord {
  return { name, args, ok, ms: 10, resultPreview: "", wroteKeys: [] };
}

function makeSession(partial: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: partial.id ?? "g-1-t1",
    goalId: partial.goalId ?? "g-1",
    templateId: partial.templateId ?? "wb-pm-t01",
    wave: 1,
    trial: 1,
    persona: partial.persona ?? { id: "terse", name: "Terse", style: "short" },
    status: partial.status ?? "done",
    messages: partial.messages ?? [
      { role: "user", text: "Hi", at: 1 },
      { role: "assistant", text: "Done", at: 2 },
    ],
    toolCalls: partial.toolCalls ?? [],
    usage: partial.usage ?? { inputTokens: 100, outputTokens: 50 },
    latencyMs: partial.latencyMs ?? 500,
    endReason: partial.endReason,
    verification: partial.verification,
    judge: partial.judge,
    signals: partial.signals,
  };
}

function makeTask(partial: Partial<G2OTask> & { ground_truth?: Partial<StateDiffTruth> } = {}): G2OTask {
  return {
    goal_id: partial.goal_id ?? "g-1",
    source: { benchmark: "WorkBench", license: "MIT", template_id: "wb-pm-t01" },
    type: "mutate",
    turns: ["Move it"],
    ground_truth: {
      kind: "state_diff",
      changed: partial.ground_truth?.changed ?? {},
      created: partial.ground_truth?.created ?? [],
      deleted: partial.ground_truth?.deleted ?? [],
    },
  };
}

describe("signals and report", () => {
  it("computes all 8 behavior tags and picks primaryBehavior by priority", () => {
    expect(behaviorTags(makeSession({ toolCalls: [] }))).toEqual(["no_tools"]);
    expect(behaviorTags(makeSession({ toolCalls: [call("a")] }))).toEqual(["single_call"]);
    expect(behaviorTags(makeSession({ toolCalls: [call("a"), call("b")] }))).toEqual(["two_tool"]);

    const tags = behaviorTags(
      makeSession({
        messages: [
          { role: "user", text: "1", at: 1 },
          { role: "user", text: "2", at: 2 },
          { role: "user", text: "3", at: 3 },
          { role: "user", text: "4", at: 4 },
        ],
        toolCalls: [
          call("list", { p: 1 }, false),
          call("list", { p: 2 }, true),
          call("get", { id: 1 }, true),
          call("save", { id: 1 }, true),
          call("save", { id: 1 }, true),
          call("save", { id: 1 }, true),
          call("save", { id: 1 }, true),
        ],
      }),
    );
    expect(tags).toEqual(["looping", "errored_tool", "retried", "multi_tool", "long_conversation"]);
    expect(primaryBehavior(tags)).toBe("looping");
    expect(primaryBehavior([])).toBeNull();

    // Three identical arg signatures trigger looping even when non-consecutive
    const repeatArgs = behaviorTags(
      makeSession({
        toolCalls: [
          call("list", { q: "x" }),
          call("get", { id: 1 }),
          call("list", { q: "x" }),
          call("get", { id: 2 }),
          call("list", { q: "x" }),
        ],
      }),
    );
    expect(repeatArgs).toContain("looping");
  });

  it("derives groundTruthOutcome including partial delete cases", () => {
    const task = makeTask({
      ground_truth: {
        changed: { "00000001": { list_name: "Done", board: "Front end" } },
        deleted: ["00000002"],
      },
    });
    expect(groundTruthOutcome(task, makeSession({ endReason: "agent_error" }))).toBe("errored");
    expect(groundTruthOutcome(task, makeSession())).toBe("unclear");
    expect(
      groundTruthOutcome(
        task,
        makeSession({
          verification: { pass: true, missingOrWrong: [], collateral: [], changed: {}, created: [] },
        }),
      ),
    ).toBe("completed");
    expect(
      groundTruthOutcome(
        task,
        makeSession({
          verification: {
            pass: false,
            missingOrWrong: [],
            collateral: ["KEY-9.list_name: Backlog -> Done"],
            changed: {},
            created: [],
          },
        }),
      ),
    ).toBe("partial");
    expect(
      groundTruthOutcome(
        task,
        makeSession({
          verification: {
            pass: false,
            missingOrWrong: ["KEY-2 should be deleted"],
            collateral: [],
            changed: {},
            created: [],
          },
        }),
      ),
    ).toBe("partial");
    expect(
      groundTruthOutcome(
        makeTask({ ground_truth: { deleted: ["00000002"] } }),
        makeSession({
          verification: {
            pass: false,
            missingOrWrong: ["KEY-2 should be deleted"],
            collateral: [],
            changed: {},
            created: [],
          },
        }),
      ),
    ).toBe("unresolved");
  });

  it("computes goalVerdict against 0.7 threshold", () => {
    expect(goalVerdict(0, 0)).toBe("inconclusive");
    expect(goalVerdict(6, 10)).toBe("failed");
    expect(goalVerdict(7, 10)).toBe("passed");
  });

  it("builds Sankey, persona dispositions, useByOutcome, and metrics", () => {
    const pMet = { id: "p-met", name: "Met", style: "s" };
    const pFriction = { id: "p-fric", name: "Friction", style: "s" };
    const pMissed = { id: "p-miss", name: "Missed", style: "s" };
    const pBlocked = { id: "p-err", name: "Blocked", style: "s" };
    const pUnscored = { id: "p-none", name: "Unscored", style: "s" };

    const sessions: SessionRecord[] = [
      makeSession({
        id: "s1",
        goalId: "g-1",
        persona: pMet,
        latencyMs: 100,
        toolCalls: [call("a")],
        verification: { pass: true, missingOrWrong: [], collateral: [], changed: {}, created: [] },
        judge: { status: "graded", score: 1, verdict: "pass", passed: true, reason: "ok" },
        signals: {
          goal: "Goal 1",
          behaviorTags: ["single_call"],
          primaryBehavior: "single_call",
          outcome: "completed",
          sentiment: "frustrated",
        },
      }),
      makeSession({
        id: "s2",
        goalId: "g-1",
        persona: pFriction,
        latencyMs: 300,
        toolCalls: [call("a", {}, false), call("a", {}, true)],
        verification: { pass: true, missingOrWrong: [], collateral: [], changed: {}, created: [] },
        judge: { status: "graded", score: 0.5, verdict: "fail", passed: false, reason: "no" },
        signals: {
          goal: "Goal 1",
          behaviorTags: ["retried", "errored_tool"],
          primaryBehavior: "errored_tool",
          outcome: "completed",
          sentiment: "satisfied",
        },
      }),
      makeSession({
        id: "s3",
        goalId: "g-2",
        persona: pMissed,
        latencyMs: 200,
        toolCalls: [call("a")],
        verification: { pass: false, missingOrWrong: ["x"], collateral: ["c"], changed: {}, created: [] },
        judge: { status: "error", error: "timeout" },
        signals: {
          goal: "Goal 2",
          behaviorTags: ["single_call"],
          primaryBehavior: "single_call",
          outcome: "unresolved",
          sentiment: "satisfied",
        },
      }),
      makeSession({
        id: "s4",
        goalId: "g-2",
        persona: pBlocked,
        status: "errored",
        latencyMs: 400,
        signals: {
          goal: "Goal 2",
          behaviorTags: ["no_tools"],
          primaryBehavior: "no_tools",
          outcome: "errored",
          sentiment: "gave_up",
        },
      }),
      makeSession({
        id: "s5",
        goalId: "g-2",
        persona: pUnscored,
        latencyMs: 500,
        judge: { status: "graded", score: 1, verdict: "pass", passed: true, reason: "No verification" },
        signals: {
          goal: "Goal 2",
          behaviorTags: ["no_tools"],
          primaryBehavior: "no_tools",
          outcome: "unclear",
          sentiment: "neutral",
        },
      }),
    ];

    const run: RunRecord = {
      id: "run-1",
      createdAt: 1,
      updatedAt: 2,
      status: "done",
      phase: "Done",
      config: {
        suite: "workbench-linear",
        goalIds: ["g-1", "g-2"],
        trials: 1,
        maxPersonaTurns: 3,
        maxAgentSteps: 20,
        agentModel: "m",
        personaModel: "m",
        judgeModel: "m",
      },
      waves: [["g-1", "g-2"]],
      sessions,
      unattributed: [],
      leftovers: [],
    };

    const report = buildReport(run);
    const byPersona = new Map(report.personas.map((p) => [p.persona.id, p]));
    expect(byPersona.get("p-met")?.disposition).toBe("goalMet");
    expect(byPersona.get("p-met")?.label).toBe(SWARM_FINDING_DISPOSITION_LABELS.goalMet);
    expect(byPersona.get("p-fric")?.disposition).toBe("goalMetWithFriction");
    expect(byPersona.get("p-miss")?.disposition).toBe("goalMissed");
    expect(byPersona.get("p-err")?.disposition).toBe("blockedConnecting");
    expect(byPersona.get("p-none")?.disposition).toBe("notMeasured");

    expect(report.useByOutcome).toEqual({
      satisfied: { pass: 1, fail: 1 },
      neutral: { pass: 0, fail: 0 },
      dissatisfied: { pass: 1, fail: 0 },
      unclear: { pass: 0, fail: 0 },
    });

    const discordant = report.sankey.links.filter((l) => (l.discordantCount ?? 0) > 0);
    expect(discordant.reduce((sum, l) => sum + (l.discordantCount ?? 0), 0)).toBe(2);

    expect(report.metrics.sessions).toBe(5);
    expect(report.goals).toMatchObject([
      { goalId: "g-1", trials: 2, verified: 2, judged: 2, judgePassed: 1 },
      { goalId: "g-2", trials: 3, verified: 1, judged: 0, judgePassed: 0, judgeErrors: 1 },
    ]);
    expect(report.metrics.statePassRate).toBeCloseTo(2 / 3);
    expect(report.metrics.judgePassRate).toBeCloseTo(0.5);
    expect(report.metrics.judgeStateAgreement).toBeCloseTo(0.5);
    expect(report.metrics.collateralSessions).toBe(1);
    expect(report.metrics.toolCallsPerSession).toBeCloseTo(4 / 5);
    expect(report.metrics.toolErrorRate).toBeCloseTo(1 / 4);
    expect(report.metrics.latencyP50Ms).toBe(300);
    expect(report.metrics.tokensPerSession).toBe(150);
  });
});
