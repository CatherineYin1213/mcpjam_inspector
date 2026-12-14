/**
 * Keeps a WorkBench environment (Linear WB, Jira WB) at its fixture between
 * users of it, so several client × model combos can run on the same dataset.
 *
 * Only one holder uses an environment at a time: an Evaluate iteration whose
 * run includes the environment's server, or a whole swarm run. Each holder
 * starts from the fixture and puts it back when done, so a write in one
 * iteration never leaks into the next. Local inspector only.
 */
import { HOSTED_MODE } from "../config.js";
import { logger } from "../utils/logger.js";
import { makeWorkbenchSuite } from "./datasets/workbench-suite.js";
import { jiraWb } from "./environments/jira-wb.js";
import { linearWb } from "./environments/linear-wb.js";
import type { WorkbenchBackend } from "./environments/workbench-backend.js";

const BACKENDS: WorkbenchBackend[] = [linearWb, jiraWb];

/** `Linear WB`, `linear-wb` and `linear_wb` all name the same environment. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The WorkBench environments among a run's servers, matched by name. */
export function restorableEnvironments(
  serverNames: readonly string[],
  backends: readonly WorkbenchBackend[] = BACKENDS,
): WorkbenchBackend[] {
  const keys = new Set(serverNames.map(nameKey));
  return backends.filter((b) => [b.id, b.label, b.serverId].some((n) => keys.has(nameKey(n))));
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

export type ResetEnvironment = (backend: WorkbenchBackend) => Promise<string[]>;

/** Puts the environment back to its fixture; returns issues it could not clean up. */
const resetToFixture: ResetEnvironment = async (backend) => {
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
};

async function resetLogged(backend: WorkbenchBackend, when: string, reset: ResetEnvironment) {
  try {
    const leftovers = await reset(backend);
    if (leftovers.length) {
      logger.warn("[g2o-restore] issues left after reset; remove them by hand", {
        environment: backend.id,
        when,
        leftovers,
      });
    }
  } catch (error) {
    logger.warn("[g2o-restore] could not reset the environment to its fixture", {
      environment: backend.id,
      when,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Runs `work` while holding every WorkBench environment among `serverNames`,
 * resetting each to its fixture before and after. Reset problems are logged,
 * never thrown, so they cannot strand an iteration. Without a matching,
 * ready environment, `work` just runs.
 */
export async function withEnvironmentRestore<T>(
  serverNames: readonly string[],
  work: () => Promise<T>,
  options: {
    signal?: AbortSignal;
    backends?: readonly WorkbenchBackend[];
    reset?: ResetEnvironment;
  } = {},
): Promise<T> {
  if (HOSTED_MODE || process.env.G2O_EVAL_RESTORE === "0") return await work();
  const envs = restorableEnvironments(serverNames, options.backends).filter(
    (b) => b.readiness().length === 0,
  );
  if (!envs.length) return await work();
  const reset = options.reset ?? resetToFixture;
  const releases: Array<() => void> = [];
  try {
    // Fixed order, so two holders of the same pair cannot wait on each other.
    for (const env of [...envs].sort((a, b) => a.id.localeCompare(b.id))) {
      releases.push(await acquire(env.id, options.signal));
    }
    for (const env of envs) await resetLogged(env, "before", reset);
    try {
      return await work();
    } finally {
      for (const env of envs) await resetLogged(env, "after", reset);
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
