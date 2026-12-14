import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// A stand-in for seed_env.py: `--check` reports Stripe ready and Neon missing a
// key; a reset of `neon` fails the way the script reports failures.
const dir = mkdtempSync(join(tmpdir(), "g2o-seed-"));
const fakePython = join(dir, "python");
writeFileSync(
  fakePython,
  `#!/bin/sh
case "$2" in
  --check) echo '{"neon": ["NEON_DATABASE_URL in ~/.mcpjam/eval.env"], "stripe": []}' ;;
  *) case "$4" in
       neon) echo "✗ neon: missing NEON_DATABASE_URL in ~/.mcpjam/eval.env"; exit 1 ;;
       *) echo "✓ $4: already matches the fixture" ;;
     esac ;;
esac
`,
);
chmodSync(fakePython, 0o755);
const previous = process.env.G2O_PYTHON;
process.env.G2O_PYTHON = fakePython;
afterAll(() => {
  process.env.G2O_PYTHON = previous;
});

const { seededAccounts } = await import("../environments/seeded-accounts.js");
const account = (id: string) => seededAccounts.find((a) => a.id === id)!;

describe("seeded accounts", () => {
  it("reports readiness from the script's --check", () => {
    expect(account("stripe").readiness()).toEqual([]);
    expect(account("neon").readiness()).toEqual(["NEON_DATABASE_URL in ~/.mcpjam/eval.env"]);
    expect(account("gmail").readiness()).toEqual(["seed_env.py does not know gmail."]);
  });

  it("resets with --apply --prune and surfaces the script's failure line", async () => {
    await expect(account("stripe").reset()).resolves.toEqual([]);
    await expect(account("neon").reset()).rejects.toThrow(
      "neon: missing NEON_DATABASE_URL in ~/.mcpjam/eval.env",
    );
  });
});
