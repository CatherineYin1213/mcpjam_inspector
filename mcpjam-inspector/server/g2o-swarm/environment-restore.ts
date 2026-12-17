/**
 * Keeps the G2O-Bench test data at its fixture between users of it, so several
 * client × model combos can run the same dataset without inheriting each
 * other's writes.
 *
 * Only one holder uses an environment at a time: an Evaluate iteration whose
 * run includes one of the environment's servers, or a whole swarm run. Each
 * holder starts from the fixture and puts it back when done. A reset that
 * finds nothing changed only reads. Local inspector only.
 *
 * To cover another dataset, add a `RestorableEnvironment` to `ENVIRONMENTS`
 * and take its server off `UNRESTORED`.
 */
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HOSTED_MODE } from "../config.js";
import { logger } from "../utils/logger.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { acquireD1Lock, d1LockConfig, type D1Hold } from "./env-lock-d1.js";
import { githubWb } from "./environments/github-wb.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
import { notionMcpmark } from "./environments/notion-mcpmark.js";
import { seededAccounts } from "./environments/seeded-accounts.js";
import type { WorkbenchBackend } from "./environments/workbench-backend.js";

/** Test data an Evaluate run or a swarm run can change, and how to put it back. */
export interface RestorableEnvironment {
  id: string;
  label: string;
  /** Server names or ids whose writes land in this data. */
  serverNames: readonly string[];
  /** Why it cannot be reset right now; empty when it can. */
  readiness(): string[];
  /** Puts the data back to its fixture; returns what it could not clean up. */
  reset(): Promise<string[]>;
}

/** A WorkBench issue tracker: reset rewrites changed fixture rows and discards created issues. */
function workbench(backend: WorkbenchBackend, aliases: readonly string[] = []): RestorableEnvironment {
  return {
    id: backend.id,
    label: backend.label,
    serverNames: [backend.id, backend.label, backend.serverId, ...aliases],
    readiness: () => backend.readiness(),
    async reset() {
      const session = await makeWorkbenchSuite(backend).open();
      try {
        return await session.reset();
      } finally {
        await session.close().catch((error: unknown) => {
          logger.warn("[g2o-restore] could not close the reset connection", {
            environment: backend.id,
            error: String(error),
          });
        });
      }
    },
  };
}

const ENVIRONMENTS: RestorableEnvironment[] = [
  // Evaluate's `Linear` server is a different workspace, so only `Linear WB` matches.
  workbench(linearWb),
  // Evaluate's `Jira` server uses the same site and credential as Jira WB.
  workbench(jiraWb, ["Jira"]),
  // Evaluate's `GitHub` server is read-only (`X-MCP-Readonly`), so it cannot write there.
  workbench(githubWb),
  // WorkBench CRM, mailbox and calendar, and the authored Cloudflare account.
  ...seededAccounts,
  // The MCPMark Notion templates (Evaluate's `Notion` server).
  notionMcpmark,
];

/** `Linear WB`, `linear-wb` and `linear_wb` all name the same environment. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The restorable environments among a run's servers, matched by name. */
export function restorableEnvironments(
  serverNames: readonly string[],
  environments: readonly RestorableEnvironment[] = ENVIRONMENTS,
  includeDatasetIds = false,
): RestorableEnvironment[] {
  const keys = new Set(serverNames.map(nameKey));
  // Benchmark inputs use gsheets and gcalendar. Keep ordinary server matching unchanged.
  return environments.filter(
    (env) =>
      (includeDatasetIds && keys.has(nameKey(env.id))) ||
      env.serverNames.some((name) => keys.has(nameKey(name))),
  );
}

/** The server ids and names an Evaluate run uses, from its servers snapshot. */
export function evalServerNames(
  serverIds: readonly string[],
  environment: { servers?: readonly unknown[]; serverBindings?: readonly unknown[] } | undefined,
): string[] {
  const bound = (environment?.serverBindings ?? []).map((binding) =>
    binding && typeof binding === "object" ? (binding as { serverName?: unknown }).serverName : undefined,
  );
  return [...serverIds, ...(environment?.servers ?? []), ...bound].filter(
    (name): name is string => typeof name === "string",
  );
}

const queues = new Map<string, Promise<void>>();
const LOCK_POLL_MS = 50;

function lockDirPath(): string {
  const base =
    process.env.G2O_SWARM_LOCK_DIR?.trim() ||
    join(process.env.G2O_SWARM_RUNS_DIR?.trim() || join(homedir(), ".mcpjam", "g2o-swarm"), "locks");
  mkdirSync(base, { recursive: true });
  return base;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

function tryRemoveStaleLock(lockFile: string): boolean {
  try {
    const raw = readFileSync(lockFile, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    if (!Number.isFinite(pid) || isPidAlive(pid)) return false;
    unlinkSync(lockFile);
    return true;
  } catch {
    // Lock file was removed or unreadable between retries; let openSync re-check.
    return false;
  }
}

async function acquireFileLock(
  id: string,
  signal?: AbortSignal,
  lockDir = lockDirPath(),
): Promise<() => void> {
  mkdirSync(lockDir, { recursive: true });
  const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const lockFile = join(lockDir, `${safeId}.lock`);
  for (;;) {
    signal?.throwIfAborted();
    try {
      const fd = openSync(lockFile, "wx", 0o600);
      try {
        writeFileSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      return () => {
        try {
          if (readFileSync(lockFile, "utf8").trim() === String(process.pid)) {
            unlinkSync(lockFile);
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            logger.warn("[g2o-restore] failed to release environment lock file", {
              lockFile,
              error: String(error),
            });
          }
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (tryRemoveStaleLock(lockFile)) continue;
      await waitOrAbort(
        new Promise<void>((resolve) => setTimeout(resolve, LOCK_POLL_MS)),
        signal,
      );
    }
  }
}

function waitOrAbort(wait: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return wait;
  if (signal.aborted) return Promise.reject(signal.reason);
  return Promise.race([
    wait,
    new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  ]);
}

/** A held environment lock. */
interface Hold {
  /** Whether the last holder on any machine left it clean; undefined without the D1 lock. */
  clean?: boolean;
  release(clean: boolean): Promise<void>;
}

/**
 * Waits for the in-process queue, the cross-process file lock and, when
 * configured, the cross-machine D1 lock.
 */
async function acquire(
  id: string,
  signal?: AbortSignal,
  lockDir?: string,
): Promise<Hold> {
  const previous = queues.get(id) ?? Promise.resolve();
  let free!: () => void;
  const mine = new Promise<void>((resolve) => {
    free = resolve;
  });
  const tail = previous.then(() => mine);
  queues.set(id, tail);
  let releaseFileLock: (() => void) | undefined;
  let remote: D1Hold | undefined;
  const release = async (clean: boolean) => {
    await remote?.release(clean);
    releaseFileLock?.();
    free();
    if (queues.get(id) === tail) queues.delete(id);
  };
  try {
    await waitOrAbort(previous, signal);
    releaseFileLock = await acquireFileLock(id, signal, lockDir);
    const config = d1LockConfig();
    if (config) remote = await acquireD1Lock(config, id, signal);
  } catch (error) {
    // Keep our place in the queue until the holder ahead finishes.
    void previous.then(() => release(false));
    throw error;
  }
  return { clean: remote?.clean, release };
}

/**
 * Environments the last holder left at the fixture. Holders take turns, so the
 * next one can skip its own reset before starting; a slow reset (Notion waits
 * for search to catch up) then runs once per iteration instead of twice.
 */
const clean = new WeakSet<RestorableEnvironment>();

/** Resets `env`; true when it is known to be at the fixture afterwards. */
async function resetLogged(env: RestorableEnvironment, when: string): Promise<boolean> {
  try {
    const leftovers = await env.reset();
    if (leftovers.length) {
      logger.warn("[g2o-restore] issues left after reset; remove them by hand", {
        environment: env.id,
        when,
        leftovers,
      });
    }
    return leftovers.length === 0;
  } catch (error) {
    logger.warn("[g2o-restore] could not reset the environment to its fixture", {
      environment: env.id,
      when,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/**
 * Runs `work` while holding every restorable environment among `serverNames`,
 * resetting each to its fixture before (unless the last holder just did) and
 * after. By default reset failures are logged. A strict benchmark run also
 * rejects a missing fixture, a failed reset or an incomplete cleanup.
 */
export async function withEnvironmentRestore<T>(
  serverNames: readonly string[],
  work: () => Promise<T>,
  options: {
    signal?: AbortSignal;
    environments?: readonly RestorableEnvironment[];
    strict?: boolean;
  } = {},
): Promise<T> {
  if (HOSTED_MODE || process.env.G2O_EVAL_RESTORE === "0") return await work();
  const envs = restorableEnvironments(serverNames, options.environments, options.strict).filter(
    (env) => {
      const ready = env.readiness().length === 0;
      if (!ready && options.strict)
        throw new Error("Fixture not ready: " + env.label);
      return ready;
    },
  );
  if (!envs.length) return await work();
  const holds = new Map<RestorableEnvironment, Hold>();
  const leftClean = new Set<RestorableEnvironment>();
  try {
    // Fixed order, so two holders of the same pair cannot wait on each other.
    for (const env of [...envs].sort((a, b) => a.id.localeCompare(b.id))) {
      holds.set(env, await acquire(env.id, options.signal));
    }
    for (const env of envs) {
      if (
        !(holds.get(env)?.clean ?? clean.has(env)) &&
        !(await resetLogged(env, "before")) &&
        options.strict
      ) {
        throw new Error("Fixture reset failed: " + env.label);
      }
      clean.delete(env);
    }
    const failed: string[] = [];
    let result: T;
    try {
      result = await work();
    } finally {
      for (const env of envs) {
        if (await resetLogged(env, "after")) {
          clean.add(env);
          leftClean.add(env);
        } else failed.push(env.label);
      }
    }
    if (failed.length && options.strict) {
      throw new Error("Fixture cleanup failed: " + failed.join(", "));
    }
    return result;
  } finally {
    for (const [env, hold] of holds) await hold.release(leftClean.has(env));
  }
}

/** Holds one environment (or fallback service/environment lock IDs) for a swarm run. */
export async function withEnvironmentHeld<T>(
  serverNames: string | readonly string[],
  work: () => Promise<T>,
): Promise<T> {
  if (HOSTED_MODE) return await work();
  const inputs = typeof serverNames === "string" ? [serverNames] : serverNames;
  const envs = restorableEnvironments(inputs, undefined, true);
  const lockIds = new Set<string>(envs.map((env) => env.id));
  if (!envs.length) {
    for (const name of inputs) {
      const normalized = name.trim().toLowerCase();
      if (normalized) lockIds.add(normalized);
    }
  }
  const holds: Hold[] = [];
  try {
    // Fixed order prevents deadlocks across multi-service environments (e.g. `comm`).
    for (const id of [...lockIds].sort((a, b) => a.localeCompare(b))) {
      holds.push(await acquire(id));
    }
    // The swarm resets after each wave, but a stopped or failed run may not have.
    for (const env of envs) {
      clean.delete(env);
    }
    return await work();
  } finally {
    // The run's last wave reset may not have happened, so it never vouches for the data.
    for (const hold of holds.reverse()) await hold.release(false);
  }
}
