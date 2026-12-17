/**
 * Shares the G2O environment locks between machines through one Cloudflare D1
 * table, so teammates running the same fixtures take turns instead of
 * resetting each other's data mid-run.
 *
 * One row per environment. Taking the lock writes the row when it is free or
 * its `expires_at` has passed; the holder pushes `expires_at` forward while it
 * runs and clears the row when done, recording whether it left the fixture
 * clean. A machine that dies stops renewing, so its row expires and the next
 * holder takes over (and resets first, since nobody vouched for the data).
 * A machine that finds the lock taken reserves the next turn (`wanted_by`), so
 * a holder running many trials cannot take it straight back after each one.
 *
 * On when G2O_ENV_LOCK_D1_API_TOKEN (a Cloudflare API token with D1 edit) is
 * set alongside G2O_ENV_LOCK_D1_ACCOUNT_ID and G2O_ENV_LOCK_D1_DATABASE_ID;
 * see docs/local-secrets.md. Times come from D1, so clock skew between
 * machines does not matter.
 */
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { logger } from "../utils/logger.js";

export interface D1LockConfig {
  accountId: string;
  databaseId: string;
  apiToken: string;
  /** Shown to whoever waits on this holder. */
  holder: string;
}

export interface D1LockTiming {
  leaseSeconds: number;
  renewMs: number;
  pollMs: number;
}

/** A lock held in D1. */
export interface D1Hold {
  /** True when the last holder released it and left the fixture clean. */
  clean: boolean;
  release(clean: boolean): Promise<void>;
}

const DEFAULT_TIMING: D1LockTiming = { leaseSeconds: 120, renewMs: 30_000, pollMs: 5_000 };
const NOW = "CAST(strftime('%s','now') AS INTEGER)";

/** The D1 lock settings from the environment, or undefined when it is off. */
export function d1LockConfig(env: NodeJS.ProcessEnv = process.env): D1LockConfig | undefined {
  const accountId = env.G2O_ENV_LOCK_D1_ACCOUNT_ID?.trim();
  const databaseId = env.G2O_ENV_LOCK_D1_DATABASE_ID?.trim();
  const apiToken = env.G2O_ENV_LOCK_D1_API_TOKEN?.trim();
  // The token turns it on, so a shared env block can carry the ids with it blank.
  if (!apiToken) return undefined;
  if (!accountId || !databaseId) {
    throw new Error(
      "G2O_ENV_LOCK_D1_API_TOKEN is set: also set G2O_ENV_LOCK_D1_ACCOUNT_ID and G2O_ENV_LOCK_D1_DATABASE_ID",
    );
  }
  const holder = env.G2O_ENV_LOCK_HOLDER?.trim() || `${hostname()}:${process.pid}`;
  return { accountId, databaseId, apiToken, holder };
}

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.errors)) return "no error detail";
  const messages = body.errors
    .map((error) => (isRecord(error) && typeof error.message === "string" ? error.message : ""))
    .filter(Boolean);
  return messages.join("; ") || "no error detail";
}

async function query(
  config: D1LockConfig,
  sql: string,
  params: Array<string | number>,
  signal?: AbortSignal,
): Promise<Row[]> {
  const url =
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}` +
    `/d1/database/${encodeURIComponent(config.databaseId)}/query`;
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql, params }),
    signal,
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`D1 lock query failed (HTTP ${response.status}): the reply was not JSON`);
  }
  if (!response.ok || !isRecord(body) || body.success !== true || !Array.isArray(body.result)) {
    throw new Error(`D1 lock query failed (HTTP ${response.status}): ${errorText(body)}`);
  }
  const first: unknown = body.result[0];
  if (!isRecord(first) || !Array.isArray(first.results)) return [];
  return first.results.filter(isRecord);
}

const schemaReady = new Map<string, Promise<void>>();

function ensureSchema(config: D1LockConfig, signal?: AbortSignal): Promise<void> {
  const key = `${config.accountId}/${config.databaseId}`;
  let ready = schemaReady.get(key);
  if (!ready) {
    ready = query(
      config,
      `CREATE TABLE IF NOT EXISTS g2o_env_locks (
        id TEXT PRIMARY KEY,
        lease TEXT,
        holder TEXT,
        expires_at INTEGER,
        clean INTEGER NOT NULL DEFAULT 0,
        wanted_by TEXT,
        wanted_until INTEGER
      )`,
      [],
      signal,
    ).then(() => undefined);
    ready.catch(() => schemaReady.delete(key));
    schemaReady.set(key, ready);
  }
  return ready;
}

/**
 * Writes the lock row when it is free (and not reserved by another waiter) or
 * expired. An expired lease's holder never vouched for the data, so the new
 * holder starts unclean.
 */
const ACQUIRE_SQL = `INSERT INTO g2o_env_locks (id, lease, holder, expires_at, clean)
VALUES (?1, ?2, ?3, ${NOW} + ?4, 0)
ON CONFLICT(id) DO UPDATE SET
  lease = excluded.lease,
  holder = excluded.holder,
  expires_at = excluded.expires_at,
  clean = CASE WHEN g2o_env_locks.lease IS NULL THEN g2o_env_locks.clean ELSE 0 END,
  wanted_by = CASE WHEN g2o_env_locks.wanted_by = excluded.holder THEN NULL ELSE g2o_env_locks.wanted_by END
WHERE (
  g2o_env_locks.lease IS NULL AND (
    g2o_env_locks.wanted_by IS NULL
    OR g2o_env_locks.wanted_by = excluded.holder
    OR g2o_env_locks.wanted_until < ${NOW}
  )
) OR g2o_env_locks.expires_at < ${NOW}
RETURNING clean`;

/** Claims the next turn unless another waiter holds a live claim. */
const RESERVE_SQL = `UPDATE g2o_env_locks SET wanted_by = ?2, wanted_until = ${NOW} + ?3
WHERE id = ?1 AND (wanted_by IS NULL OR wanted_by = ?2 OR wanted_until < ${NOW})`;

/** Waits until this machine holds `id` in D1, renewing it until released. */
export async function acquireD1Lock(
  config: D1LockConfig,
  id: string,
  signal?: AbortSignal,
  timing: D1LockTiming = DEFAULT_TIMING,
): Promise<D1Hold> {
  await ensureSchema(config, signal);
  const lease = randomUUID();
  let loggedWait = false;
  for (;;) {
    signal?.throwIfAborted();
    const won = await query(config, ACQUIRE_SQL, [id, lease, config.holder, timing.leaseSeconds], signal);
    if (won.length) return holdLease(config, id, lease, won[0].clean === 1, timing);
    // Outlive a couple of polls, so a waiter that dies frees its claim quickly.
    const claimSeconds = Math.ceil((timing.pollMs * 3) / 1000);
    await query(config, RESERVE_SQL, [id, config.holder, claimSeconds], signal);
    if (!loggedWait) {
      loggedWait = true;
      const [current] = await query(
        config,
        `SELECT holder, expires_at - ${NOW} AS seconds_left FROM g2o_env_locks WHERE id = ?1`,
        [id],
        signal,
      );
      logger.info("[g2o-restore] waiting for an environment another machine holds", {
        environment: id,
        holder: current?.holder,
        secondsLeftOnLease: current?.seconds_left,
      });
    }
    await sleep(timing.pollMs, undefined, { signal });
  }
}

function holdLease(
  config: D1LockConfig,
  id: string,
  lease: string,
  clean: boolean,
  timing: D1LockTiming,
): D1Hold {
  const renew = async () => {
    try {
      const kept = await query(
        config,
        `UPDATE g2o_env_locks SET expires_at = ${NOW} + ?3 WHERE id = ?1 AND lease = ?2 RETURNING id`,
        [id, lease, timing.leaseSeconds],
      );
      if (!kept.length) {
        logger.error("[g2o-restore] lost the environment lock; another machine may now use it", {
          environment: id,
        });
      }
    } catch (error) {
      logger.warn("[g2o-restore] could not renew the environment lock", {
        environment: id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const timer = setInterval(() => void renew(), timing.renewMs);
  timer.unref();
  let released = false;
  return {
    clean,
    async release(leftClean: boolean) {
      if (released) return;
      released = true;
      clearInterval(timer);
      try {
        await query(
          config,
          `UPDATE g2o_env_locks SET lease = NULL, holder = NULL, expires_at = NULL, clean = ?3
           WHERE id = ?1 AND lease = ?2`,
          [id, lease, leftClean ? 1 : 0],
        );
      } catch (error) {
        logger.warn("[g2o-restore] could not release the environment lock; it frees when its lease expires", {
          environment: id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
