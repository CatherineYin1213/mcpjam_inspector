import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LocalEvalCaseResult, LocalEvalRun } from "../local-evals-api";
import { LocalEvalRunReport } from "../LocalEvalRunReport";
import { buildLocalRunReport } from "../local-run-report";

const result: LocalEvalCaseResult = {
  id: "addition-codex-t1",
  caseId: "addition",
  caseTitle: "Addition",
  prompt: "What is 2 + 3?",
  harnessId: "codex",
  trial: 1,
  status: "done",
  passed: true,
  reasons: [],
  assistantText: "5",
  toolCalls: [],
  usage: { inputTokens: 120, outputTokens: 10, cachedReadTokens: 40 },
  latencyMs: 250,
};

const current: LocalEvalRun = {
  id: "leval_first",
  createdAt: 1,
  updatedAt: 2,
  status: "done",
  phase: "Done",
  suiteId: "lsuite_addition",
  suiteName: "Arithmetic",
  harnesses: ["codex"],
  serverNames: [],
  trials: 1,
  permissionPolicy: "approve",
  results: [result],
  summaries: [
    {
      harnessId: "codex",
      total: 1,
      passed: 1,
      passRate: 1,
      toolCallsPerCase: 0,
      toolErrorRate: 0,
      latencyP50Ms: 250,
      tokensPerCase: 130,
      cachedTokensPerCase: 40,
    },
  ],
};

const comparison: LocalEvalRun = {
  ...current,
  id: "leval_second",
  permissionPolicy: "deny",
  results: [
    { ...result, passed: false, assistantText: "6", reasons: ["Wrong sum"] },
  ],
  summaries: [{ ...current.summaries[0], passed: 0, passRate: 0 }],
};

describe("local run reports", () => {
  it("keeps identical client and result IDs in separate columns", () => {
    const { columns, rows } = buildLocalRunReport(current, comparison);
    expect(new Set(columns.map((column) => column.key)).size).toBe(2);
    expect(rows).toHaveLength(1);
    expect(rows[0].cells.map((cell) => cell.entry?.passed)).toEqual([
      true,
      false,
    ]);
  });

  it("keeps edited prompts separate and aligns trials with the correct run", () => {
    const { rows } = buildLocalRunReport(current, {
      ...comparison,
      trials: 2,
      results: [
        { ...result, trial: 1, prompt: "What is 3 + 4?" },
        { ...result, trial: 2, prompt: "What is 3 + 4?" },
      ],
    });
    expect(
      rows.map((row) => row.cells.map((cell) => cell.entry?.trial)),
    ).toEqual([
      [1, undefined],
      [undefined, 1],
      [undefined, 2],
    ]);
  });

  it("shows each run's policy, trial count and small token counts", () => {
    render(
      <LocalEvalRunReport
        run={current}
        comparison={{
          ...comparison,
          trials: 2,
          summaries: [{ ...comparison.summaries[0], passAllTrialsRate: 0 }],
        }}
        onStop={vi.fn()}
      />,
    );
    const row = within(screen.getByRole("row", { name: /Addition/ }));
    expect(row.getByText("pass")).toBeVisible();
    expect(row.getByText("fail")).toBeVisible();
    expect(screen.getByText(/policy: approve/)).toBeVisible();
    expect(screen.getByText(/policy: deny/)).toBeVisible();
    expect(screen.getByText("pass^2: 0%")).toBeVisible();
    expect(screen.getAllByText(/130 tokens\/case · 40 cached/)).toHaveLength(2);
  });
});
