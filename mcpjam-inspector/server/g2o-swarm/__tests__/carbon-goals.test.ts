import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getSuite } from "../suites.js";

const goals = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../../../../examples/evals/g2o-bench/carbon-goals.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, string[]>;

describe("Carbon run goals", () => {
  it("lists the 486 goal–server pairs Hydrogen, Neon and GPT ran", () => {
    expect(Object.values(goals).reduce((sum, ids) => sum + ids.length, 0)).toBe(486);
  });

  it("names goals that exist in each suite", () => {
    for (const [suite, ids] of Object.entries(goals)) {
      expect(ids.filter((id) => !getSuite(suite).task(id)), suite).toEqual([]);
    }
  });
});
