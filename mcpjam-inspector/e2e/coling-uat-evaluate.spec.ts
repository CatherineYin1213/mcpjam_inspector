import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LocalEvalRun, LocalEvalSuite } from "../server/local-evals/types";
import {
  startColingUatApp,
  startFixtureMcpServer,
  type ColingUatAppHandle,
  type FixtureMcpHandle,
} from "./fixtures/coling-uat-harness";

test.describe("COLING UAT — Evaluate (/evaluate) Local Suites & ACP Harnesses", () => {
  test.describe.configure({ mode: "serial" });

  let fixture: FixtureMcpHandle | null = null;
  let app: ColingUatAppHandle | null = null;

  test.beforeAll(async () => {
    fixture = await startFixtureMcpServer();
    app = await startColingUatApp({
      MCP_CONFIG_DATA: JSON.stringify({
        mcpServers: {
          "Eval Fixture": { type: "http", url: fixture.url },
        },
      }),
    });
  });

  test.afterAll(async () => {
    await app?.stop();
    await fixture?.stop();
  });

  test("creates a local eval suite without sign-in, persists across reload, and exposes local ACP harnesses", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(app!.accessUrl("/evaluate"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    // Signed-out Evaluate must render without a sign-in wall.
    const createBtn = page
      .getByRole("button", { name: "Create suite" })
      .first();
    await expect(createBtn).toBeVisible({ timeout: 20_000 });
    await createBtn.click();

    const nameInput = page.getByTestId("create-suite-name");
    await expect(nameInput).toBeVisible({ timeout: 15_000 });
    await nameInput.fill("COLING UAT Local Suite");
    await page.getByTestId("create-suite-continue").click();

    // Confirm suite persisted to LOCAL_EVALS_DIR/suites.json and navigated out of /create.
    const suitesFile = path.join(app!.localEvalsDir, "suites.json");
    await expect.poll(() => existsSync(suitesFile), { timeout: 15_000 }).toBe(true);
    const savedSuites = JSON.parse(readFileSync(suitesFile, "utf8")) as Array<{
      id: string;
      name: string;
    }>;
    expect(savedSuites.some((s) => s.name === "COLING UAT Local Suite")).toBe(
      true,
    );
    await expect(page.getByText("COLING UAT Local Suite").first()).toBeVisible({
      timeout: 20_000,
    });

    // Reload /evaluate, open the Suites tab, and verify the local suite persists without sign-in.
    await page.goto(app!.accessUrl("/evaluate"));
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });
    await page
      .getByRole("navigation", { name: "Evaluate view" })
      .getByRole("button", { name: "Suites" })
      .click();
    await expect(page.getByText("COLING UAT Local Suite").first()).toBeVisible({
      timeout: 20_000,
    });

    // Verify local ACP harness detection endpoint returns registered CLIs.
    const hostsRes = await page.request.get(
      `${app!.serverUrl}/api/mcp/local-evals/hosts`,
      {
        headers: { "X-MCP-Session-Auth": `Bearer ${app!.token}` },
      },
    );
    expect(hostsRes.ok()).toBe(true);
    const hostsJson = (await hostsRes.json()) as {
      hosts: Array<{ id: string; installed: boolean }>;
    };
    const hostIds = hostsJson.hosts.map((h) => h.id);
    expect(hostIds).toEqual(
      expect.arrayContaining(["claude-code", "codex", "copilot"]),
    );

    expect(errors).toEqual([]);
  });

  test("edits and deletes local cases without losing saved rules", async ({
    page,
  }) => {
    const name = "Local case maintenance";
    const response = await page.request.post(
      `${app!.serverUrl}/api/mcp/local-evals/suites`,
      {
        headers: { "X-MCP-Session-Auth": `Bearer ${app!.token}` },
        data: {
          name,
          serverNames: ["Eval Fixture"],
          cases: [
            {
              title: "Addition",
              prompt: "Add two and three",
              expectedTools: ["add"],
            },
            {
              title: "Keep quiet",
              prompt: "Do not echo",
              polarity: "negative",
              forbiddenTools: ["echo"],
            },
          ],
        },
      },
    );
    expect(response.ok()).toBe(true);
    const { suite }: { suite: LocalEvalSuite } = await response.json();
    const savedCases = () => {
      const file = path.join(app!.localEvalsDir, "suites.json");
      const suites: LocalEvalSuite[] = JSON.parse(readFileSync(file, "utf8"));
      return suites.find((item) => item.id === suite.id)?.cases;
    };

    const quiet = page.getByRole("button", { name: /^Keep quiet/ });
    const openCases = async () => {
      await page.goto(app!.accessUrl("/evaluate"));
      await page.getByRole("button", { name: "Suites", exact: true }).click();
      await page.getByText(name, { exact: true }).first().click();
      // Some layouts open directly on the case list when there are no runs.
      const viewCases = page.getByRole("button", { name: "View test cases" });
      await expect(quiet.or(viewCases)).toBeVisible();
      if (await viewCases.isVisible()) await viewCases.click();
      await expect(quiet).toBeVisible();
    };

    await openCases();
    await quiet.click();
    const prompt = page.getByRole("textbox", {
      name: "What does the user ask?",
    });
    await expect(prompt).toHaveValue("Do not echo");
    await expect(
      page.getByText("No tools should be called", { exact: true }),
    ).toHaveCount(0);
    await prompt.fill("Avoid calling echo");
    const toolErrors = page.getByRole("switch", {
      name: /Fail this case when a tool call/,
    });
    await toolErrors.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const edited = {
      ...suite.cases[1],
      prompt: "Avoid calling echo",
      forbidToolErrors: false,
    };
    await expect.poll(savedCases).toEqual([suite.cases[0], edited]);

    await openCases();
    await page
      .getByRole("button", { name: "Delete test case: Addition" })
      .click();
    await page
      .getByRole("dialog", { name: "Delete test case" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect.poll(savedCases).toEqual([edited]);
    await expect(page.getByRole("button", { name: /^Addition/ })).toHaveCount(
      0,
    );
    await quiet.click();
    await expect(prompt).toHaveValue(edited.prompt);
    await expect(toolErrors).not.toBeChecked();

    await page.getByRole("button", { name: "Add assertion or action" }).click();
    await page
      .getByRole("button", { name: /^No tools should be called/ })
      .click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(savedCases).toEqual([{ ...edited, forbiddenTools: [] }]);
    await openCases();
    await quiet.click();
    await expect(
      page.getByText("No tools should be called", { exact: true }),
    ).toBeVisible();
  });

  test("selects a local client in a signed-out suite with no saved clients", async ({
    page,
  }) => {
    const response = await page.request.post(
      `${app!.serverUrl}/api/mcp/local-evals/suites`,
      {
        headers: { "X-MCP-Session-Auth": `Bearer ${app!.token}` },
        data: {
          name: "Local run setup",
          serverNames: ["Eval Fixture"],
          cases: [{ title: "Greeting", prompt: "Say hello" }],
        },
      },
    );
    expect(response.ok()).toBe(true);
    const { suite }: { suite: LocalEvalSuite } = await response.json();
    // Exercise setup without requiring an installed CLI or starting an agent.
    await page.route("**/local-evals/hosts", (route) =>
      route.fulfill({
        json: { hosts: [{ id: "codex", displayName: "Codex", installed: true }] },
      }),
    );
    await page.route("**/local-evals/hosts/codex/models", (route) =>
      route.fulfill({ json: { models: [] } }),
    );
    await page.goto(app!.accessUrl(`/evaluate/suite/${suite.id}`));
    await page.getByRole("button", { name: "Run", exact: true }).first().click();
    const add = page.getByRole("button", { name: "Add client" });
    const start = page.getByRole("button", { name: "Start run" });
    await expect(start).toBeDisabled();
    await expect(add).toBeEnabled();
    await add.click();
    await page.getByTestId("client-row-codex").click();
    await page.keyboard.press("Escape");
    await expect(start).toBeEnabled();
    await expect(
      page.getByRole("textbox", { name: "Codex model override" }),
    ).toBeEnabled();
    const count = page.getByRole("spinbutton", { name: "Iterations per case" });
    await count.fill("6");
    await expect(start).toBeDisabled();
    const setup = page.getByRole("dialog", { name: /Set up run/ });
    await expect(setup.getByRole("alert")).toContainText("1 to 5");
    await count.fill("5");
    await expect(start).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "More iterations" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Remove Codex" }).click();
    await expect(start).toBeDisabled();
    await expect(count).toHaveAttribute("max", "10");
  });

  async function seedVerdicts(page: Page, runId: string) {
    // Create a local suite with 2 cases via the supported local-evals API.
    const createRes = await page.request.post(
      `${app!.serverUrl}/api/mcp/local-evals/suites`,
      {
        headers: {
          "X-MCP-Session-Auth": `Bearer ${app!.token}`,
          "Content-Type": "application/json",
        },
        data: {
          name: "COLING UAT Verdicts Suite",
          serverNames: ["Eval Fixture"],
          cases: [
            {
              title: "Add two numbers",
              prompt: "Use add(2, 3)",
              polarity: "positive",
              expectedTools: ["add"],
              forbiddenTools: [],
              forbidToolErrors: true,
            },
            {
              title: "Reject errored MCP tool call",
              prompt: "Use echo",
              polarity: "positive",
              expectedTools: ["echo"],
              forbiddenTools: [],
              forbidToolErrors: true,
            },
          ],
        },
      },
    );
    expect(createRes.ok()).toBe(true);
    const { suite } = (await createRes.json()) as {
      suite: { id: string; name: string; cases: Array<{ id: string; title: string; prompt: string }> };
    };

    // Persist a completed LocalEvalRun record into LOCAL_EVALS_DIR/runs/
    // using the server's exact LocalEvalRun schema to verify run report rendering.
    const runsDir = path.join(app!.localEvalsDir, "runs");
    mkdirSync(runsDir, { recursive: true });
    const now = Date.now();
    const runRecord: LocalEvalRun = {
      id: runId,
      createdAt: now - 5_000,
      updatedAt: now,
      status: "done",
      phase: "Completed",
      suiteId: suite.id,
      suiteName: suite.name,
      harnesses: ["claude-code"],
      serverNames: ["Eval Fixture"],
      trials: 1,
      permissionPolicy: "bypass",
      results: [
        {
          id: `${runId}_0`,
          caseId: suite.cases[0].id,
          caseTitle: suite.cases[0].title,
          prompt: suite.cases[0].prompt,
          polarity: "positive",
          harnessId: "claude-code",
          model: "claude-sonnet",
          trial: 1,
          status: "done",
          passed: true,
          reasons: [],
          predicateResults: [
            { type: "expected_tools", passed: true, reason: "Called add" },
          ],
          assistantText: "The sum is 5.",
          toolCalls: [
            {
              name: "add",
              args: { a: 2, b: 3 },
              ok: true,
              ms: 42,
              resultPreview: "5",
              source: "mcp",
            },
          ],
          turns: 1,
          costUsd: 0.0021,
          permissions: { requested: 0, allowed: 0, rejected: 0, cancelled: 0 },
          usage: { inputTokens: 120, outputTokens: 30, cachedReadTokens: 0, totalTokens: 150 },
          latencyMs: 320,
        },
        {
          id: `${runId}_1`,
          caseId: suite.cases[1].id,
          caseTitle: suite.cases[1].title,
          prompt: suite.cases[1].prompt,
          polarity: "positive",
          harnessId: "claude-code",
          model: "claude-sonnet",
          trial: 1,
          status: "done",
          passed: false,
          earliestFailedStage: "tool_call",
          reasons: ["MCP tool echo returned an error result"],
          predicateResults: [
            { type: "forbid_tool_errors", passed: false, reason: "echo returned error" },
          ],
          assistantText: "Tool returned an error.",
          toolCalls: [
            {
              name: "echo",
              args: { text: "bad" },
              ok: false,
              ms: 18,
              resultPreview: "MCP error",
              source: "mcp",
            },
          ],
          turns: 1,
          costUsd: 0.0014,
          permissions: { requested: 0, allowed: 0, rejected: 0, cancelled: 0 },
          usage: { inputTokens: 90, outputTokens: 20, cachedReadTokens: 0, totalTokens: 110 },
          latencyMs: 210,
        },
      ],
      summaries: [
        {
          harnessId: "claude-code",
          model: "claude-sonnet",
          total: 2,
          passed: 1,
          passRate: 0.5,
          positiveTotal: 2,
          positivePassed: 1,
          positivePassRate: 0.5,
          negativeTotal: 0,
          negativePassed: 0,
          negativePassRate: null,
          passAllTrialsRate: null,
          mcpToolCallsPerCase: 1,
          toolCallsPerCase: 1,
          toolErrorRate: 0.5,
          turnsPerCase: 1,
          latencyP50Ms: 265,
          tokensPerCase: 130,
          cachedTokensPerCase: 0,
          costUsdTotal: 0.0035,
          costUsdPerCase: 0.00175,
          permissions: { requested: 0, allowed: 0, rejected: 0, cancelled: 0 },
        },
      ],
    };
    writeFileSync(
      path.join(runsDir, `${runId}.json`),
      JSON.stringify(runRecord, null, 2),
    );

    return runRecord;
  }

  test("renders Local Eval Run Report with pass/fail verdicts, rejected MCP error calls, and token totals", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const run = await seedVerdicts(page, "leval_uat_verdicts_01");
    await page.goto(
      app!.accessUrl(`/evaluate/suite/${run.suiteId}/runs/${run.id}`),
    );
    await expect(page.getByTestId("app-shell")).toBeVisible({
      timeout: 30_000,
    });

    await expect(page.getByText("1/2 passed", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("50%", { exact: true })).toBeVisible();
    const passed = page.getByRole("row", { name: /Add two numbers/ });
    await expect(passed.getByText("pass", { exact: true })).toBeVisible();
    const failed = page.getByRole("row", { name: /Reject errored MCP tool call/ });
    await expect(failed.getByText("fail", { exact: true })).toBeVisible();
    await failed.click();
    await expect(page.getByText("Stage: Tool call", { exact: true })).toBeVisible();
    await expect(page.getByText("MCP tool echo returned an error result")).toBeVisible();
    await expect(page.getByText("$0.0035").first()).toBeVisible();
    await expect(page.getByText(/130 tokens/)).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("compares two runs of the same client and recovers from an unavailable comparison", async ({
    page,
  }) => {
    const run = await seedVerdicts(page, "leval_uat_current");
    // Local result IDs can repeat across launches of the same case.
    const earlier: LocalEvalRun = {
      ...run,
      id: "leval_uat_earlier",
      createdAt: run.createdAt - 60_000,
      updatedAt: run.updatedAt - 60_000,
      permissionPolicy: "deny",
      results: [
        {
          ...run.results[0],
          passed: false,
          reasons: ["Expected the sum to be 5"],
          predicateResults: [],
          assistantText: "The sum is 6.",
        },
        run.results[1],
      ],
      summaries: run.summaries.map((summary) => ({
        ...summary,
        passed: 0,
        passRate: 0,
        positivePassed: 0,
        positivePassRate: 0,
      })),
    };
    writeFileSync(
      path.join(app!.localEvalsDir, "runs", `${earlier.id}.json`),
      JSON.stringify(earlier),
    );
    await page.goto(
      app!.accessUrl(`/evaluate/suite/${run.suiteId}/runs/${run.id}`),
    );
    const select = page.getByTestId("local-run-compare-select");
    const choose = async (name: RegExp) => {
      await select.click();
      await page.getByRole("option", { name }).click();
    };
    await choose(/claude-sonnet/);
    const row = page.getByRole("row", { name: /Add two numbers/ });
    await expect(row.getByText("pass", { exact: true })).toBeVisible();
    await expect(row.getByText("fail", { exact: true })).toBeVisible();
    await row.click();
    await expect(
      page.getByText("The sum is 5.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("The sum is 6.", { exact: true }),
    ).toBeVisible();
    const download = async (name: string) => {
      const saved = page.waitForEvent("download");
      await page.getByRole("button", { name, exact: true }).click();
      return readFileSync(await (await saved).path(), "utf8");
    };
    expect(JSON.parse(await download("JSON"))).toEqual({
      runs: [run, earlier],
    });
    const csv = (await download("CSV")).split("\n");
    expect(csv[0]).toMatch(/permission_policy,run_id,trials$/);
    expect(csv[1]).toContain(`,bypass,${run.id},1`);
    expect(csv[2]).toContain(`,deny,${earlier.id},1`);
    await choose(/Single run view/);
    await expect(row.getByText("fail", { exact: true })).toHaveCount(0);
    await expect(page.getByText("The sum is 6.", { exact: true })).toHaveCount(
      0,
    );
    expect(JSON.parse(await download("JSON"))).toEqual(run);
    expect((await download("CSV")).split("\n")[0]).toMatch(
      /permission_policy$/,
    );

    await page.route(`**/local-evals/runs/${earlier.id}`, (route) =>
      route.fulfill({ status: 404, json: { error: "Run not found" } }),
    );
    await choose(/claude-sonnet/);
    const alert = page.getByRole("alert").filter({ hasText: "Couldn't load" });
    await expect(alert).toContainText("comparison run");
    await expect(alert).not.toContainText("Run not found");
    await choose(/Single run view/);
    await expect(alert).toHaveCount(0);
    await expect(row.getByText("pass", { exact: true })).toBeVisible();
  });

  test("live opt-in: executes a real local ACP harness eval against Check Fixture", async ({
    page,
  }) => {
    const liveHarness =
      process.env.MCPJAM_UAT_LIVE_ACP === "1"
        ? process.env.MCPJAM_E2E_COPILOT === "1"
          ? "copilot"
          : "claude-code"
        : null;
    test.skip(
      !liveHarness,
      "Set MCPJAM_UAT_LIVE_ACP=1 to run a live local ACP evaluation turn.",
    );

    test.setTimeout(210_000);
    const suiteRes = await page.request.post(
      `${app!.serverUrl}/api/mcp/local-evals/suites`,
      {
        headers: {
          "X-MCP-Session-Auth": `Bearer ${app!.token}`,
          "Content-Type": "application/json",
        },
        data: {
          name: "COLING Live ACP Suite",
          serverNames: ["Eval Fixture"],
          cases: [
            {
              title: "Call add tool",
              prompt:
                "Call the add tool with a=4 and b=6 and report 10 in your final reply.",
              polarity: "positive",
              expectedTools: ["add"],
              forbiddenTools: [],
              expectedToolArgs: { add: { a: 4, b: 6 } },
              expectedSubstring: "10",
              forbidToolErrors: true,
            },
          ],
        },
      },
    );
    expect(suiteRes.ok()).toBe(true);
    const { suite } = (await suiteRes.json()) as { suite: { id: string } };

    const launchRes = await page.request.post(
      `${app!.serverUrl}/api/mcp/local-evals/runs`,
      {
        headers: {
          "X-MCP-Session-Auth": `Bearer ${app!.token}`,
          "Content-Type": "application/json",
        },
        data: {
          suiteId: suite.id,
          harnesses: [liveHarness],
          mcpServers: [{ type: "http", name: "Eval Fixture", url: fixture!.url, headers: [] }],
          serverNames: ["Eval Fixture"],
          trials: 1,
          permissionPolicy: "bypass",
        },
      },
    );
    expect(launchRes.status()).toBe(202);
    const { id: runId } = (await launchRes.json()) as { id: string };

    await page.goto(app!.accessUrl(`/evaluate/suite/${suite.id}/runs/${runId}`));
    // The card also renders the tool error rate, which can itself be 100%.
    const readRun = async (): Promise<LocalEvalRun> => {
      const response = await page.request.get(
        `${app!.serverUrl}/api/mcp/local-evals/runs/${runId}`,
        { headers: { "X-MCP-Session-Auth": `Bearer ${app!.token}` } },
      );
      expect(response.ok()).toBe(true);
      return response.json();
    };
    await expect
      .poll(async () => (await readRun()).status, { timeout: 180_000 })
      .not.toBe("running");
    const run = await readRun();
    expect(run.id).toBe(runId);
    expect(run.status).toBe("done");
    expect(run.results).toHaveLength(1);
    const [result] = run.results;
    expect(result.harnessId).toBe(liveHarness);
    expect(result.status).toBe("done");
    expect(result.passed).toBe(true);
    expect(result.toolCalls).toContainEqual(
      expect.objectContaining({
        name: "add",
        source: "mcp",
        args: { a: 4, b: 6 },
        ok: true,
      }),
    );
    await expect(page.getByText("1/1 passed", { exact: true })).toBeVisible();
    await expect(page.getByText("100%", { exact: true })).toBeVisible();
  });
});
