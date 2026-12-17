import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tsImport } from "tsx/esm/api";
import { runFlowAnalysis } from "../server/g2o-swarm/flow/pipeline";
import type { AskJson } from "../server/g2o-swarm/flow/types";
import type { RunRecord } from "../server/g2o-swarm/types";
import {
  startColingUatApp,
  type ColingUatAppHandle,
} from "./fixtures/coling-uat-harness";

function buildUatSwarmRun(runId: string): RunRecord {
  const createdAt = Date.now() - 20_000;
  const sessions: RunRecord["sessions"] = [
    {
      id: "wb-pm-003-t1",
      goalId: "wb-pm-003",
      templateId: "assign_tasks",
      wave: 1,
      trial: 1,
      persona: { id: "terse", name: "Terse PM", style: "terse" },
      status: "done",
      messages: [
        { role: "user", text: "Assign Anaya's backlog task to Priya.", at: 1 },
        { role: "assistant", text: "Updated the task owner to Priya.", at: 2 },
        { role: "user", text: "Great, looks done, thanks!", at: 3 },
      ],
      toolCalls: [
        {
          name: "update_issue",
          args: { id: "wb-pm-003", assignee: "priya@example.com" },
          ok: true,
          ms: 120,
          resultPreview: "updated",
          wroteKeys: ["wb-pm-003"],
        },
      ],
      usage: { inputTokens: 420, outputTokens: 95 },
      latencyMs: 980,
      verification: {
        pass: false,
        missingOrWrong: ["assignee remained Anaya"],
        collateral: [],
        changed: {},
        created: [],
      },
      signals: {
        goal: "Assign task",
        behaviorTags: ["single_call"],
        primaryBehavior: "single_call",
        outcome: "unresolved",
        inferredOutcome: "completed",
        sentiment: "satisfied",
      },
    },
    {
      id: "wb-pm-043-t1",
      goalId: "wb-pm-043",
      templateId: "move_board",
      wave: 2,
      trial: 1,
      persona: { id: "careful", name: "Careful Lead", style: "detailed" },
      status: "done",
      messages: [
        { role: "user", text: "Move overdue tasks to In Review.", at: 1 },
        { role: "assistant", text: "Moved the overdue tasks to In Review.", at: 2 },
        { role: "user", text: "Verified on the board, that solved it.", at: 3 },
      ],
      toolCalls: [
        {
          name: "list_issues",
          args: {},
          ok: true,
          ms: 80,
          resultPreview: "ok",
          wroteKeys: [],
        },
        {
          name: "update_issue",
          args: { id: "wb-pm-043", list_name: "In Review" },
          ok: true,
          ms: 110,
          resultPreview: "updated",
          wroteKeys: ["wb-pm-043"],
        },
      ],
      usage: { inputTokens: 510, outputTokens: 130 },
      latencyMs: 1240,
      verification: {
        pass: true,
        missingOrWrong: [],
        collateral: [],
        changed: { "wb-pm-043": { list_name: ["Backlog", "In Review"] } },
        created: [],
      },
      signals: {
        goal: "Move tasks",
        behaviorTags: ["two_tool"],
        primaryBehavior: "two_tool",
        outcome: "completed",
        inferredOutcome: "completed",
        sentiment: "satisfied",
      },
    },
  ];

  const run: RunRecord = {
    id: runId,
    createdAt,
    updatedAt: createdAt + 15_000,
    status: "done",
    phase: "Done",
    config: {
      harness: "direct",
      suite: "workbench-linear",
      goalIds: ["wb-pm-003", "wb-pm-043"],
      trials: 1,
      maxPersonaTurns: 4,
      maxAgentSteps: 8,
      agentModel: "gpt-6.1-terra",
      personaModel: "gpt-6.1-terra",
      judgeModel: "gpt-6.1-terra",
    },
    waves: [["wb-pm-003"], ["wb-pm-043"]],
    sessions,
    unattributed: [],
    leftovers: [],
  };
  return run;
}

const deterministicFlowAsk: AskJson = async ({ system, prompt }) => {
  const usage = { inputTokens: 10, outputTokens: 10 };
  if (system.startsWith("You summarize")) {
    const isAssign = prompt.includes("Assign Anaya");
    return {
      value: {
        goal: isAssign ? "Reassign backlog item" : "Move overdue item",
        behavior: isAssign ? "Single update call" : "Listed then moved task",
        outcome: isAssign ? "Claimed task updated" : "Board updated cleanly",
      },
      ...usage,
    };
  }
  if (system.startsWith("You read")) {
    const isCourtesy = prompt.includes("Great, looks done, thanks!");
    return {
      value: {
        sentiment: isCourtesy ? "Polite acceptance without check" : "Confirmed board change",
        quote: isCourtesy
          ? "Great, looks done, thanks!"
          : "Verified on the board, that solved it.",
        basis: isCourtesy ? "politeness_only" : "explicit",
        tone: "positive",
      },
      ...usage,
    };
  }
  if (system.includes("You build a taxonomy of")) {
    if (system.includes("You build a taxonomy of goal")) {
      return {
        value: {
          categories: [{ name: "Task Updates", description: "Updating PM task fields" }],
        },
        ...usage,
      };
    }
    if (system.includes("You build a taxonomy of behavior")) {
      return {
        value: {
          categories: [{ name: "Direct Tool Execution", description: "Calls MCP write tools" }],
        },
        ...usage,
      };
    }
    if (system.includes("You build a taxonomy of outcome")) {
      return {
        value: {
          categories: [{ name: "Task State Claimed", description: "Agent reported completion" }],
        },
        ...usage,
      };
    }
    return {
      value: {
        categories: [
          {
            name: "Positive Response",
            description: "User responded positively",
            tone: "positive",
          },
        ],
      },
      ...usage,
    };
  }
  if (system.startsWith("Assign each")) {
    const matches = [...prompt.matchAll(/(\d+)\./g)].map((m) => Number(m[1]));
    const categoryName = system.includes("Assign each sentiment")
      ? "Positive Response"
      : system.includes("Assign each outcome")
        ? "Task State Claimed"
        : system.includes("Assign each behavior")
          ? "Direct Tool Execution"
          : "Task Updates";
    return {
      value: {
        labels: matches.map((i) => ({ i, category: categoryName })),
      },
      ...usage,
    };
  }
  return {
    value: {
      mood: "Trusting",
      tone: "positive",
      reason: "Users accepted task updates positively.",
    },
    ...usage,
  };
};

test.describe("COLING UAT — Swarms (/swarms) G2O & TNT-LLM Session Flow", () => {
  test.describe.configure({ mode: "serial" });

  let app: ColingUatAppHandle | null = null;
  const runId = "g2o_uat_flow_01";
  const skippedId = "g2o_uat_skipped";
  const mixedId = "g2o_uat_mixed";

  test.beforeAll(async () => {
    app = await startColingUatApp();
    mkdirSync(path.join(app.g2oRunsDir, "flow"), { recursive: true });

    // Load the server's generated JSON catalogs with its normal tsx loader.
    const { buildReport }: typeof import("../server/g2o-swarm/report") =
      await tsImport("../server/g2o-swarm/report.ts", import.meta.url);
    const run = buildUatSwarmRun(runId);
    run.report = {
      ...buildReport(run),
      summary: "One of two tasks reached its verified end state.",
    };
    const runPath = path.join(app.g2oRunsDir, `${runId}.json`);
    writeFileSync(runPath, JSON.stringify(run, null, 2));

    const skipped = buildUatSwarmRun(skippedId);
    skipped.config.skipJudgeAndClassifier = true;
    skipped.report = { ...buildReport(skipped), summary: "LLM judge skipped." };
    // Older reports counted every unjudged session as a judge error.
    for (const goal of skipped.report.goals) goal.judgeErrors = goal.trials;
    writeFileSync(path.join(app.g2oRunsDir, `${skippedId}.json`), JSON.stringify(skipped));

    const mixed = buildUatSwarmRun(mixedId);
    mixed.config.trials = 2;
    const [failed, passed] = mixed.sessions;
    failed.judge = { status: "error", error: "Judge unavailable" };
    passed.judge = { status: "graded", score: 1, verdict: "pass", passed: true, reason: "Verified" };
    mixed.sessions.push(
      {
        ...failed,
        id: "wb-pm-003-t2",
        trial: 2,
        status: "errored",
        error: "Could not connect",
        messages: [],
        toolCalls: [],
        verification: undefined,
        judge: undefined,
        signals: undefined,
      },
      { ...passed, id: "wb-pm-043-t2", trial: 2, judge: failed.judge },
    );
    mixed.report = { ...buildReport(mixed), summary: "One scored trial." };
    // Older reports stored the total number of trials and omitted both denominators.
    const legacy = JSON.stringify(mixed, (key, value) =>
      key === "verified" || key === "judged" ? undefined : value,
    );
    writeFileSync(path.join(app.g2oRunsDir, `${mixedId}.json`), legacy);

    // Generate the TNT-LLM flow report using the server's real pipeline.
    const flowReport = await runFlowAnalysis(run, deterministicFlowAsk, {
      model: "uat-flow-model",
      product: "workbench",
    });
    writeFileSync(
      path.join(app.g2oRunsDir, "flow", `${runId}.json`),
      JSON.stringify(flowReport, null, 2),
    );
  });

  test.afterAll(async () => {
    await app?.stop();
  });

  test("shows skipped judging without rewriting a saved report", async ({ page }) => {
    const file = path.join(app!.g2oRunsDir, `${skippedId}.json`);
    const original = readFileSync(file, "utf8");
    await page.goto(app!.accessUrl("/swarms"));
    await page.getByRole("button", { name: new RegExp(skippedId) }).click();
    await expect(page.getByText("LLM judge pass rate").locator("..")).toContainText("Skipped");
    const goals = page.getByRole("table").filter({ hasText: "Judge errors" });
    const row = goals.getByRole("row").filter({ hasText: "wb-pm-003" });
    await expect(row.getByRole("cell")).toHaveText(["wb-pm-003", "failed", "1", "0/1", "Skipped", "0"]);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("uses verified and graded trials for goal fractions in a saved report", async ({ page }) => {
    const file = path.join(app!.g2oRunsDir, `${mixedId}.json`);
    const original = readFileSync(file, "utf8");
    await page.goto(app!.accessUrl("/swarms"));
    await page.getByRole("button", { name: new RegExp(mixedId) }).click();
    await expect(page.getByText("LLM judge pass rate").locator("..")).toContainText("100%");
    const goals = page.getByRole("table").filter({ hasText: "Judge errors" });
    const cells = (id: string) => goals.getByRole("row").filter({ hasText: id }).getByRole("cell");
    await expect(cells("wb-pm-003")).toHaveText(["wb-pm-003", "failed", "2", "0/1", "—", "1"]);
    await expect(cells("wb-pm-043")).toHaveText(["wb-pm-043", "passed", "2", "2/2", "1/1", "1"]);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("renders signed-out G2O Swarms, validates Codex harness fields, and drills into TNT-LLM Session flow & persona sentiment", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/swarms"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    const trials = page.getByLabel("Trials per goal");
    await trials.fill("2.5");
    await expect(trials).toHaveValue("2");
    await expect(
      page.getByText(/5 goals × 2 trials = 10 sessions/),
    ).toBeVisible();

    // Harness selector validates Codex model fields cleanly without crashing.
    const harnessSelect = page.getByRole("combobox", { name: "Harness" });
    await expect(harnessSelect).toBeVisible({ timeout: 20_000 });
    await harnessSelect.click();
    await page.getByRole("option", { name: "Codex App Server" }).click();

    const codexModelInput = page.getByLabel("Codex agent model");
    await expect(codexModelInput).toHaveValue("gpt-6.1-terra");
    await codexModelInput.fill("");
    const modelError = page
      .getByRole("alert")
      .filter({ hasText: "Enter both model names" });
    await expect(modelError).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start run" }),
    ).toBeDisabled();
    await codexModelInput.fill("gpt-6.1-terra");
    await expect(modelError).toHaveCount(0);

    // Open the persisted G2O run and verify TNT-LLM Persona Sentiment + Session flow.
    await page.getByRole("button", { name: new RegExp(runId) }).click();
    await expect(
      page.getByRole("heading", { name: `Run ${runId}` }),
    ).toBeVisible({ timeout: 15_000 });

    const personaSection = page.getByTestId("g2o-persona-sentiment");
    await expect(personaSection).toBeVisible({ timeout: 15_000 });
    await expect(personaSection.getByText("Terse PM")).toBeVisible();
    await expect(personaSection.getByText("Careful Lead")).toBeVisible();
    await expect(personaSection.getByText("Trusting").first()).toBeVisible();

    // Verify TNT-LLM Session flow Sankey and mismatch summary metrics.
    await expect(
      page.getByText(/1 positive on a failed end state · 1 courtesy only on failed/),
    ).toBeVisible();
    const sankey = page.getByRole("group", {
      name: "Session flow: goal, behavior, outcome, sentiment",
    });
    await expect(sankey).toBeVisible();

    // Click a theme node in the Session flow Sankey to inspect matching sessions.
    await sankey
      .getByRole("button", { name: /Positive Response/i })
      .first()
      .click();
    const flowSessions = page.getByTestId("g2o-flow-sessions");
    await expect(flowSessions).toBeVisible();
    await expect(
      flowSessions.getByText("Tone disagrees with end state"),
    ).toBeVisible();
    await expect(flowSessions.getByText(/Basis: Courtesy only/)).toBeVisible();
    await expect(
      flowSessions.getByText(/Basis: Explicit evaluation/),
    ).toBeVisible();
    await expect(
      flowSessions.getByText(/Great, looks done, thanks!/),
    ).toBeVisible();

    // Confirm the original run JSON file was never modified by reading TNT-LLM flow.
    const rawRun = JSON.parse(
      readFileSync(path.join(app!.g2oRunsDir, `${runId}.json`), "utf8"),
    ) as RunRecord;
    expect(rawRun.id).toBe(runId);
    expect(rawRun.sessions).toHaveLength(2);

    expect(errors).toEqual([]);
  });
});
