/**
 * The G2O-Bench test accounts that `examples/evals/g2o-bench/scripts/seed_env.py`
 * keeps at their fixture: the WorkBench CRM (Neon, Supabase, Google Sheets,
 * Stripe, Paddle), the WorkBench mailbox and calendar (Gmail, Google Calendar)
 * and the authored Cloudflare account. A reset runs the script with
 * `--apply --prune`, the same operation that seeded the account, so the reset
 * and the seed data can never drift apart. Credentials stay in the script's
 * own files (`~/.mcpjam/eval.env`, `~/.mcpjam/tokens/`); none pass through here.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { benchDir } from "../datasets/workbench.js";
import type { RestorableEnvironment } from "../environment-restore.js";

/** One seeded account: the script's server name and the Evaluate servers that write to it. */
const ACCOUNTS: Array<{ id: string; label: string; serverNames: string[] }> = [
  { id: "neon", label: "Neon (WorkBench CRM)", serverNames: ["Neon", "mcpmark-neon"] },
  { id: "supabase", label: "Supabase (WorkBench CRM)", serverNames: ["Supabase", "mcpmark-supabase"] },
  { id: "gsheets", label: "Google Sheets (WorkBench CRM)", serverNames: ["Google Sheets"] },
  { id: "stripe", label: "Stripe sandbox", serverNames: ["Stripe"] },
  { id: "paddle", label: "Paddle sandbox", serverNames: ["Paddle"] },
  { id: "gmail", label: "Gmail (WorkBench mailbox)", serverNames: ["Gmail", "comm"] },
  { id: "gcalendar", label: "Google Calendar (WorkBench)", serverNames: ["Google Calendar", "comm"] },
  { id: "cloudflare", label: "Cloudflare (authored)", serverNames: ["Cloudflare"] },
];

/** A reset reads and rewrites at most a few hundred records; anything longer is stuck. */
const RESET_TIMEOUT_MS = 5 * 60_000;
/** How long a `--check` answer is reused, so readiness stays cheap per iteration. */
const CHECK_TTL_MS = 60_000;

function script(): string {
  return join(benchDir(), "scripts", "seed_env.py");
}

function python(): string {
  return process.env.G2O_PYTHON?.trim() || "python3";
}

// Bytecode caches would land next to the scripts, inside the repo.
const childEnv = () => ({ ...process.env, PYTHONDONTWRITEBYTECODE: "1" });

let checked: { at: number; missing: Record<string, string[]> } | null = null;

/** What each account still needs before a reset can run, from `seed_env.py --check`. */
function missingByAccount(): Record<string, string[]> {
  if (checked && Date.now() - checked.at < CHECK_TTL_MS) return checked.missing;
  const all = (reason: string) => Object.fromEntries(ACCOUNTS.map((a) => [a.id, [reason]]));
  let missing: Record<string, string[]>;
  if (!existsSync(script())) {
    missing = all(`G2O-Bench seed script not found at ${script()}.`);
  } else {
    try {
      const out = execFileSync(python(), [script(), "--check"], {
        env: childEnv(),
        encoding: "utf8",
        timeout: 60_000,
      });
      missing = JSON.parse(out) as Record<string, string[]>;
    } catch (error) {
      missing = all(
        `Could not run the seed script with ${python()} (set G2O_PYTHON to another interpreter): ${
          error instanceof Error ? error.message.split("\n")[0] : String(error)
        }`,
      );
    }
  }
  checked = { at: Date.now(), missing };
  return missing;
}

function runReset(id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      python(),
      [script(), "--apply", "--prune", id],
      { env: childEnv(), encoding: "utf8", timeout: RESET_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        // The script prints one line per server and never prints a credential.
        const failure = stdout.split("\n").find((line) => line.startsWith("✗"));
        if (error || failure) reject(new Error(failure?.slice(2) ?? `seed_env.py ${id} failed: ${error?.message}`));
        else resolve();
      },
    );
  });
}

export const seededAccounts: RestorableEnvironment[] = ACCOUNTS.map((account) => ({
  ...account,
  readiness: () => missingByAccount()[account.id] ?? [`seed_env.py does not know ${account.id}.`],
  async reset() {
    await runReset(account.id);
    return [];
  },
}));
