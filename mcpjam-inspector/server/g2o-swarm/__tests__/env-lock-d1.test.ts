import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquireD1Lock, d1LockConfig, type D1LockConfig } from "../env-lock-d1.js";
import { withEnvironmentRestore, type RestorableEnvironment } from "../environment-restore.js";

interface LockRow {
  lease: string | null;
  holder: string | null;
  expiresAt: number | null;
  clean: number;
  wantedBy?: string | null;
  wantedUntil?: number | null;
}

/** An in-memory stand-in for the D1 query endpoint, with the lock table's rules. */
function fakeD1() {
  const table = new Map<string, LockRow>();
  const clock = { now: 1_000 };
  const calls: string[] = [];
  const reply = (results: unknown[]) =>
    new Response(JSON.stringify({ success: true, result: [{ results }] }), { status: 200 });
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const { sql, params }: { sql: string; params: Array<string | number> } = JSON.parse(String(init?.body));
    const verb = sql.trim().split(/\s+/)[0];
    calls.push(verb);
    const [id, second, third, fourth] = params;
    const row = table.get(String(id));
    if (verb === "CREATE") return reply([]);
    if (verb === "INSERT") {
      const holder = String(third);
      const expired = row !== undefined && row.lease !== null && (row.expiresAt ?? 0) < clock.now;
      const reservedByOther =
        row?.wantedBy != null && row.wantedBy !== holder && (row.wantedUntil ?? 0) >= clock.now;
      const free = row === undefined || (row.lease === null && !reservedByOther);
      if (!free && !expired) return reply([]);
      const clean = row && row.lease === null ? row.clean : 0;
      table.set(String(id), {
        lease: String(second),
        holder,
        expiresAt: clock.now + Number(fourth),
        clean,
        wantedBy: row?.wantedBy === holder ? null : row?.wantedBy,
        wantedUntil: row?.wantedUntil,
      });
      return reply([{ clean }]);
    }
    if (verb === "SELECT") {
      return reply(row ? [{ holder: row.holder, seconds_left: (row.expiresAt ?? 0) - clock.now }] : []);
    }
    if (verb === "UPDATE" && sql.includes("wanted_by = ?2")) {
      if (row && (row.wantedBy == null || row.wantedBy === second || (row.wantedUntil ?? 0) < clock.now)) {
        row.wantedBy = String(second);
        row.wantedUntil = clock.now + Number(third);
      }
      return reply([]);
    }
    if (verb === "UPDATE" && sql.includes("lease = NULL")) {
      if (row?.lease === second) {
        Object.assign(row, { lease: null, holder: null, expiresAt: null, clean: Number(third) });
      }
      return reply([]);
    }
    if (verb === "UPDATE") {
      if (row?.lease !== second) return reply([]);
      row.expiresAt = clock.now + Number(third);
      return reply([{ id }]);
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
  return { table, clock, calls, fetchMock };
}

const config: D1LockConfig = {
  accountId: "acct",
  databaseId: "db",
  apiToken: "test-token-placeholder",
  holder: "machine-a",
};
const fast = { leaseSeconds: 60, renewMs: 1_000_000, pollMs: 5 };

describe("D1 environment lock", () => {
  let d1: ReturnType<typeof fakeD1>;
  beforeEach(() => {
    d1 = fakeD1();
    vi.stubGlobal("fetch", d1.fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is off without a token and refuses a token without the ids", () => {
    expect(d1LockConfig({})).toBeUndefined();
    expect(
      d1LockConfig({
        G2O_ENV_LOCK_D1_ACCOUNT_ID: "acct",
        G2O_ENV_LOCK_D1_DATABASE_ID: "db",
        G2O_ENV_LOCK_D1_API_TOKEN: " ",
      }),
    ).toBeUndefined();
    expect(() =>
      d1LockConfig({ G2O_ENV_LOCK_D1_ACCOUNT_ID: "acct", G2O_ENV_LOCK_D1_API_TOKEN: "test-token-placeholder" }),
    ).toThrow(/also set G2O_ENV_LOCK_D1_ACCOUNT_ID and G2O_ENV_LOCK_D1_DATABASE_ID/);
    expect(
      d1LockConfig({
        G2O_ENV_LOCK_D1_ACCOUNT_ID: "acct",
        G2O_ENV_LOCK_D1_DATABASE_ID: "db",
        G2O_ENV_LOCK_D1_API_TOKEN: "test-token-placeholder",
        G2O_ENV_LOCK_HOLDER: "han-laptop",
      }),
    ).toEqual({ ...config, holder: "han-laptop" });
  });

  it("makes a second machine wait, then hands over the clean state", async () => {
    const first = await acquireD1Lock(config, "stripe", undefined, fast);
    expect(first.clean).toBe(false);
    expect(d1.table.get("stripe")?.holder).toBe("machine-a");

    let secondHeld = false;
    const second = acquireD1Lock({ ...config, holder: "machine-b" }, "stripe", undefined, fast).then((hold) => {
      secondHeld = true;
      return hold;
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(secondHeld).toBe(false);

    await first.release(true);
    const hold = await second;
    expect(hold.clean).toBe(true);
    expect(d1.table.get("stripe")?.holder).toBe("machine-b");
    await hold.release(false);
    expect(d1.table.get("stripe")).toMatchObject({ lease: null, holder: null, expiresAt: null, clean: 0 });
  });

  it("gives a waiting machine the next turn instead of the holder that just released", async () => {
    const first = await acquireD1Lock(config, "jira-wb", undefined, fast);
    const waiting = acquireD1Lock({ ...config, holder: "machine-b" }, "jira-wb", undefined, fast);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(d1.table.get("jira-wb")?.wantedBy).toBe("machine-b");

    await first.release(true);
    // Machine A asks again at once, but B claimed the turn while it waited.
    const again = acquireD1Lock(config, "jira-wb", undefined, fast);
    const hold = await waiting;
    expect(d1.table.get("jira-wb")?.holder).toBe("machine-b");
    await hold.release(true);
    await (await again).release(true);
  });

  it("takes over an expired lease without trusting its data", async () => {
    const crashed = await acquireD1Lock(config, "neon", undefined, fast);
    await crashed.release(true);
    await acquireD1Lock(config, "neon", undefined, fast);
    d1.clock.now += 61;

    const next = await acquireD1Lock({ ...config, holder: "machine-b" }, "neon", undefined, fast);
    expect(next.clean).toBe(false);
    expect(d1.table.get("neon")?.holder).toBe("machine-b");
  });

  it("stops waiting when the run is cancelled", async () => {
    await acquireD1Lock(config, "paddle", undefined, fast);
    const controller = new AbortController();
    const waiting = acquireD1Lock({ ...config, holder: "machine-b" }, "paddle", controller.signal, fast);
    controller.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
  });

  it("reports a D1 error without the token", async () => {
    d1.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, errors: [{ message: "Authentication error" }] }), {
        status: 403,
      }),
    );
    const failure = acquireD1Lock({ ...config, accountId: "other" }, "gmail", undefined, fast);
    await expect(failure).rejects.toThrow("D1 lock query failed (HTTP 403): Authentication error");
    await expect(failure).rejects.not.toThrow(config.apiToken);
  });

  it("skips the before-reset only when the last holder on any machine left it clean", async () => {
    const lockDir = mkdtempSync(join(tmpdir(), "g2o-d1-lock-"));
    vi.stubEnv("G2O_SWARM_LOCK_DIR", lockDir);
    vi.stubEnv("G2O_ENV_LOCK_D1_ACCOUNT_ID", "acct");
    vi.stubEnv("G2O_ENV_LOCK_D1_DATABASE_ID", "db");
    vi.stubEnv("G2O_ENV_LOCK_D1_API_TOKEN", "test-token-placeholder");
    const resets: string[] = [];
    const env: RestorableEnvironment = {
      id: "stripe",
      label: "Stripe",
      serverNames: ["Stripe"],
      readiness: () => [],
      reset: async () => {
        resets.push("reset");
        return [];
      },
    };
    try {
      await withEnvironmentRestore(["Stripe"], async () => "a", { environments: [env] });
      expect(resets).toEqual(["reset", "reset"]);
      expect(d1.table.get("stripe")).toMatchObject({ lease: null, clean: 1 });

      // Another machine took it and crashed mid-run: the next holder resets first.
      d1.table.set("stripe", { lease: "other", holder: "machine-b", expiresAt: d1.clock.now - 1, clean: 1 });
      await withEnvironmentRestore(["Stripe"], async () => "b", { environments: [env] });
      expect(resets).toEqual(["reset", "reset", "reset", "reset"]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(lockDir, { recursive: true, force: true });
    }
  });
});
