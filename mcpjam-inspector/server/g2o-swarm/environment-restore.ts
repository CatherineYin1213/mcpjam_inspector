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
import { HOSTED_MODE } from "../config.js";
import { logger } from "../utils/logger.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { githubWb } from "./environments/github-wb.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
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
];

/**
 * Servers that hold G2O-Bench data but have no reset yet. A run that uses one
 * is logged, since its writes stay. Notion holds the MCPMark template pages.
 */
const UNRESTORED = ["Notion"];

/** `Linear WB`, `linear-wb` and `linear_wb` all name the same environment. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The restorable environments among a run's servers, matched by name. */
export function restorableEnvironments(
  serverNames: readonly string[],
  environments: readonly RestorableEnvironment[] = ENVIRONMENTS,
): RestorableEnvironment[] {
  const keys = new Set(serverNames.map(nameKey));
  return environments.filter((env) => env.serverNames.some((name) => keys.has(nameKey(name))));
}

/** Servers among `serverNames` whose G2O-Bench data no reset covers yet. */
export function unrestoredServers(serverNames: readonly string[]): string[] {
  const keys = new Set(serverNames.map(nameKey));
  return UNRESTORED.filter((name) => keys.has(nameKey(name)));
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

/** Waits for the environment, then returns the function that frees it. */
async function acquire(id: string, signal?: AbortSignal): Promise<() => void> {
  const previous = queues.get(id) ?? Promise.resolve();
  let free!: () => void;
  const mine = new Promise<void>((resolve) => {
    free = resolve;
  });
  const tail = previous.then(() => mine);
  queues.set(id, tail);
  const release = () => {
    free();
    if (queues.get(id) === tail) queues.delete(id);
  };
  try {
    await waitOrAbort(previous, signal);
  } catch (error) {
    // Keep our place in the queue until the holder ahead finishes.
    void previous.then(release);
    throw error;
  }
  return release;
}

async function resetLogged(env: RestorableEnvironment, when: string) {
  try {
    const leftovers = await env.reset();
    if (leftovers.length) {
      logger.warn("[g2o-restore] issues left after reset; remove them by hand", {
        environment: env.id,
        when,
        leftovers,
      });
    }
  } catch (error) {
    logger.warn("[g2o-restore] could not reset the environment to its fixture", {
      environment: env.id,
      when,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Runs `work` while holding every restorable environment among `serverNames`,
 * resetting each to its fixture before and after. Reset problems are logged,
 * never thrown, so they cannot strand an iteration. Without a matching,
 * ready environment, `work` just runs.
 */
export async function withEnvironmentRestore<T>(
  serverNames: readonly string[],
  work: () => Promise<T>,
  options: { signal?: AbortSignal; environments?: readonly RestorableEnvironment[] } = {},
): Promise<T> {
  if (HOSTED_MODE || process.env.G2O_EVAL_RESTORE === "0") return await work();
  const unrestored = unrestoredServers(serverNames);
  if (unrestored.length) {
    logger.warn("[g2o-restore] no reset for these servers yet; writes to their G2O-Bench data stay", {
      servers: unrestored,
    });
  }
  const envs = restorableEnvironments(serverNames, options.environments).filter(
    (env) => env.readiness().length === 0,
  );
  if (!envs.length) return await work();
  const releases: Array<() => void> = [];
  try {
    // Fixed order, so two holders of the same pair cannot wait on each other.
    for (const env of [...envs].sort((a, b) => a.id.localeCompare(b.id))) {
      releases.push(await acquire(env.id, options.signal));
    }
    for (const env of envs) await resetLogged(env, "before");
    try {
      return await work();
    } finally {
      for (const env of envs) await resetLogged(env, "after");
    }
  } finally {
    releases.forEach((release) => release());
  }
}

/** Holds one environment for a swarm run, which resets it itself. */
export async function withEnvironmentHeld<T>(
  serverName: string,
  work: () => Promise<T>,
): Promise<T> {
  const envs = HOSTED_MODE ? [] : restorableEnvironments([serverName]);
  if (!envs.length) return await work();
  const release = await acquire(envs[0].id);
  try {
    return await work();
  } finally {
    release();
  }
}
