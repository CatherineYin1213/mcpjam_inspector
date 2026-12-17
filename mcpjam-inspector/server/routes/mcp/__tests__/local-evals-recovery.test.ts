import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import localEvals from "../local-evals.js";
import { upsertLocalEvalSuite } from "../../../local-evals/store.js";

vi.mock("../../../utils/route-error-report.js", () => ({
  reportRouteFailure: vi.fn(),
}));

describe("local evaluation suite recovery", () => {
  const app = new Hono().route("/eval", localEvals);
  let dir: string;
  let file: string;
  const body = { name: "New suite", cases: [] };
  const save = () =>
    app.request("/eval/suites", { method: "POST", body: JSON.stringify(body) });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "eval-recovery-"));
    file = join(dir, "suites.json");
    vi.stubEnv("LOCAL_EVALS_DIR", dir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("allows the first save when the file is absent", async () => {
    expect(await (await app.request("/eval/suites")).json()).toEqual({
      suites: [],
    });
    expect((await save()).status).toBe(200);
  });

  it.each([
    ["truncated JSON", '[{"id":"private-data"'],
    ["an unexpected document", '{"private-data":[]}'],
    ["a broken array entry", '[{"id":"private-data","cases":null}]'],
    ["a broken case", '[{"id":"a","name":"private-data","cases":[null]}]'],
  ])("preserves %s until the user repairs it", async (_, broken) => {
    const suite = upsertLocalEvalSuite({ name: "Original", cases: [] });
    const original = readFileSync(file, "utf8");
    writeFileSync(file, broken);

    for (const action of [
      () => app.request("/eval/suites"),
      save,
      () => app.request("/eval/suites/" + suite.id, { method: "DELETE" }),
      () =>
        app.request("/eval/runs", {
          method: "POST",
          body: JSON.stringify({ suiteId: suite.id }),
        }),
    ]) {
      const response = await action();
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).toContain("suites.json");
      expect(text).not.toContain("private-data");
      expect(text).not.toContain(dir);
      expect(readFileSync(file, "utf8")).toBe(broken);
    }

    writeFileSync(file, original);
    expect((await save()).status).toBe(200);
    expect(await (await app.request("/eval/suites")).json()).toMatchObject({
      suites: expect.arrayContaining([
        expect.objectContaining({ id: suite.id }),
      ]),
    });
  });
});
