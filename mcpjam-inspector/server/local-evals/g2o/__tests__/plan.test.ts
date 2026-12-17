import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_CLI_IDS } from "../../../../shared/agent-session-protocol.js";

import { initialize, manifest } from "../batch.js";
import { selectTools, supported, opening } from "../execute.js";
import { parsePlan, inventory } from "../plan.js";

function plan(...args: string[]) {
  const parsed = parsePlan([
    "--suite",
    "litsearch-arxiv",
    "--model",
    "fixture",
    ...args,
  ]);
  if (parsed.kind !== "plan") throw new Error("missing plan");
  return parsed;
}

describe("G2O Evaluate CLI", () => {
  it("lists real registered suites, including the extended split, offline", () => {
    expect(parsePlan([]).kind).toBe("help");
    expect(parsePlan(["--list"]).kind).toBe("list");
    const rows = inventory();
    expect(rows.find((row) => row.suite === "workbench-jira")).toMatchObject({
      split: "main",
      total: 50,
    });
    expect(rows.find((row) => row.suite === "workbench-linear")?.total).toBe(
      50,
    );
    expect(rows.find((row) => row.suite === "pubmedqa-pubmed")?.total).toBe(50);
    expect(rows.filter((row) => supported(row.suite))).toHaveLength(7);
    expect(supported("workbench-github")).toBe(false);
  });
  it.each(AGENT_CLI_IDS)(
    "plans fresh trials with %s and no default model substitution",
    (harness) => {
      const p = plan("--harness", harness, "--limit", "1", "--trials", "3");
      expect(p.harness).toBe(harness);
      expect(p.effort).toBe(harness === "codex" ? "medium" : undefined);
      expect(p.trials).toBe(3);
      expect(p.goals).toHaveLength(1);
      expect(opening(p, p.goals[0])).toContain(p.goals[0].turns[0]);
      expect(JSON.stringify(manifest(p))).not.toContain("ground_truth");
    },
  );
  it("selects web datasets separately in stable order", () => {
    for (const [dataset, count] of [
      ["SimpleQA", 60],
      ["FRAMES", 40],
    ] as const) {
      const p = parsePlan([
        "--suite",
        "web-search-exa",
        "--dataset",
        dataset.toLowerCase(),
        "--dry-run",
      ]);
      if (p.kind !== "plan") throw new Error("missing plan");
      expect(p.goals).toHaveLength(count);
      expect(p.goals.every((t) => t.source.benchmark === dataset)).toBe(true);
    }
    const [a, b] = plan().goals;
    expect(plan("--goal", b.goal_id, "--goal", a.goal_id).goals).toEqual([
      a,
      b,
    ]);
  });
  it("blocks unreserved writes and unknown tools", () => {
    expect(() =>
      parsePlan(["--suite", "workbench-linear", "--model", "fixture"]),
    ).toThrow(/reserve/i);

    expect(() => selectTools("missing", {})).toThrow(/adapter/);
    expect(() => selectTools("workbench-linear", {})).toThrow(/no eligible/i);
  });
  it.each([
    ["--trials", "6"],
    ["--limit", "0"],
    ["--limit", "61"],
    ["--model", "second"],
    ["--suite", "workbench-jira"],
    ["--goal", "unknown"],
    ["--judge-model", " "],
    ["--harness", "other"],
    ["--resume"],
    ["--out", ""],
    ["--dataset", "nonexistent"],
  ])("rejects invalid %s", (...args) => {
    expect(() => plan(...args)).toThrow();
  });
  it("does not run a model by default", () => {
    expect(() => parsePlan(["--suite", "litsearch-arxiv"])).toThrow(/--model/);
  });
});

describe("resuming a frozen plan", () => {
  const tmp = mkdtempSync(join(tmpdir(), "g2o-entry-plan-"));
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });
  it("requires identical parameters and dataset content", () => {
    const dir = join(tmp, "result");
    const p = plan("--out", dir);
    expect(initialize(p)).toBe(dir);
    expect(statSync(join(dir, "manifest.json")).mode & 0o077).toBe(0);
    expect(() => initialize(p)).toThrow(/already exists/);
    const again = { ...p, resume: true };
    expect(initialize(again)).toBe(dir);
    for (const delta of [
      { trials: 3 },
      { model: "different" },
      { effort: "high" },
      { judge: "changed" },
      { goals: p.goals.map((t) => ({ ...t, turns: ["edited"] })) },
    ]) {
      expect(() => initialize({ ...again, ...delta })).toThrow(/saved plan/);
    }
  });
});
