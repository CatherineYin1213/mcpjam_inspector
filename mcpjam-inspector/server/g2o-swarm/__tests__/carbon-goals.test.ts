import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getSuite } from "../suites.js";

const benchFile = (name: string) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../../../examples/evals/g2o-bench/${name}`, import.meta.url)), "utf8"),
  ) as unknown;
const goals = benchFile("carbon-goals.json") as Record<string, string[]>;
type CarriedRecord = { suite: string; goalId: string };
const fromPr149 = benchFile("carbon-trial1-from-149.json") as {
  reuse: Array<CarriedRecord & { trial: number; pass: boolean }>;
  rerun: CarriedRecord[];
  outOfSet: CarriedRecord[];
};

describe("Carbon run goals", () => {
  it("lists the 486 goal–server pairs Hydrogen, Neon and GPT ran", () => {
    expect(Object.values(goals).reduce((sum, ids) => sum + ids.length, 0)).toBe(486);
  });

  it("names goals that exist in each suite", () => {
    for (const [suite, ids] of Object.entries(goals)) {
      expect(ids.filter((id) => !getSuite(suite).task(id)), suite).toEqual([]);
    }
  });

  it("carries 65 trial-1 records from #149 and reruns 11, all inside the goal set", () => {
    const key = (r: CarriedRecord) => `${r.suite}/${r.goalId}`;
    const inSet = (r: CarriedRecord) => goals[r.suite]?.includes(r.goalId) ?? false;
    expect(fromPr149.reuse).toHaveLength(65);
    expect(fromPr149.rerun).toHaveLength(11);
    expect(fromPr149.reuse.every((r) => r.trial === 1 && inSet(r))).toBe(true);
    expect(fromPr149.rerun.every(inSet)).toBe(true);
    expect(fromPr149.outOfSet.some(inSet)).toBe(false);
    const keys = [...fromPr149.reuse, ...fromPr149.rerun].map(key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
