import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLocalEvalLaunch, startLocalEvalRun } from "../runner.js";
import {
  getLocalEvalSuite,
  listLocalEvalRuns,
  upsertLocalEvalSuite,
} from "../store.js";

describe("local evaluation case identity", () => {
  let dir: string;
  const first = { id: "case_1", prompt: "Add 8 and 5" };
  const second = { id: "case_1", prompt: "Add 3 and 6" };
  const request = { harnesses: [], mcpServers: [], serverNames: [] };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "eval-case-ids-"));
    vi.stubEnv("LOCAL_EVALS_DIR", dir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("rejects a duplicate after trimming without replacing the saved suite", () => {
    const suite = upsertLocalEvalSuite({ name: "Sums", cases: [first] });
    expect(() =>
      upsertLocalEvalSuite({
        ...suite,
        cases: [first, { ...second, id: " case_1 " }],
      }),
    ).toThrow(/unique case IDs/);
    expect(getLocalEvalSuite(suite.id)).toEqual(suite);
  });

  it("rejects an inline ID colliding with an auto-assigned ID before launching", () => {
    expect(() =>
      startLocalEvalLaunch({
        ...request,
        inlineSuite: {
          name: "Sums",
          cases: [{ prompt: first.prompt }, second],
        },
      }),
    ).toThrow(/unique case IDs/);
    expect(listLocalEvalRuns()).toEqual([]);
  });

  it("refuses to grade an ambiguous legacy suite but leaves it available for repair", () => {
    const suite = upsertLocalEvalSuite({ name: "Sums", cases: [first] });
    const legacy = {
      ...suite,
      cases: [suite.cases[0], { ...suite.cases[0], ...second }],
    };
    writeFileSync(join(dir, "suites.json"), JSON.stringify([legacy]));
    expect(() => startLocalEvalRun({ ...request, suiteId: suite.id })).toThrow(
      /unique case IDs/,
    );
    expect(listLocalEvalRuns()).toEqual([]);
    expect(getLocalEvalSuite(suite.id)).toEqual(legacy);
  });
});
