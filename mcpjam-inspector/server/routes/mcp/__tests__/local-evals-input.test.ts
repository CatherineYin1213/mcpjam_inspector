import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLocalEvalSuite,
  listLocalEvalRuns,
  upsertLocalEvalSuite,
} from "../../../local-evals/store.js";
import localEvals from "../local-evals.js";

describe("local evaluation suite input", () => {
  let dir: string;
  const first = { prompt: "Add 1 and 2" };
  const original = { name: "Sums", cases: [first, { prompt: "Add 3 and 4" }] };
  const post = (path: string, body: unknown) =>
    localEvals.request(path, { method: "POST", body: JSON.stringify(body) });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "eval-input-"));
    vi.stubEnv("LOCAL_EVALS_DIR", dir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("rejects a null body and still allows starting a new empty suite", async () => {
    expect((await post("/suites", null)).status).toBe(400);
    const response = await post("/suites", { name: "New" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ suite: { cases: [] } });
  });

  it.each([
    ["omitted cases", {}],
    ["null cases", { cases: null }],
    ["a missing prompt", { cases: [first, {}] }],
    ["a blank prompt", { cases: [first, { prompt: "  " }] }],
  ])(
    "preserves the whole suite when a replacement has %s",
    async (_, change) => {
      const suite = upsertLocalEvalSuite(original);
      const response = await post("/suites", {
        id: suite.id,
        name: "Edited",
        ...change,
      });
      expect(response.status).toBe(400);
      expect(getLocalEvalSuite(suite.id)).toEqual(suite);
    },
  );

  it("still permits an explicit empty list to delete the final case", async () => {
    const suite = upsertLocalEvalSuite({ name: "Sums", cases: [first] });
    const response = await post("/suites", { ...suite, cases: [] });
    expect(response.status).toBe(200);
    expect(getLocalEvalSuite(suite.id)?.cases).toEqual([]);
  });

  it("rejects an incomplete inline run instead of grading a subset", async () => {
    const response = await post("/runs", {
      inlineSuite: { name: "Sums", cases: [first, { prompt: " " }] },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/case 2.*prompt/i),
    });
    expect(listLocalEvalRuns()).toEqual([]);
  });

  it.each([1.5, "oops", "2", false, null, 0, -1])(
    "refuses an invalid trial count of %j before queuing a run",
    async (trials) => {
      const response = await post("/runs", { inlineSuite: original, trials });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: expect.stringMatching(/trials.*positive integer/i),
      });
      expect(listLocalEvalRuns()).toEqual([]);
    },
  );
});
