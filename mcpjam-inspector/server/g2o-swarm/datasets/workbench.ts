/**
 * WorkBench (project-management split) as a G2O dataset: the 50-task subset,
 * the initial-state fixture, and one id map per server port. Reads
 * `examples/evals/g2o-bench/data/workbench`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stateDiffOf, type G2OTask, type WbRow } from "../types.js";

const PEOPLE = [
  "aisha",
  "anaya",
  "carlos",
  "chenwei",
  "dmitri",
  "fatima",
  "leila",
  "nia",
  "santiago",
  "yuki",
  "amir",
  "jinsoo",
  "kofi",
  "luis",
  "olga",
];

/** Short labels for the eight WorkBench project-management templates. */
export const TEMPLATE_LABELS: Record<string, string> = {
  "wb-pm-t01": "Move in-progress to review",
  "wb-pm-t02": "Create a backlog task",
  "wb-pm-t03": "Start overdue backlog tasks",
  "wb-pm-t04": "Complete tasks in review",
  "wb-pm-t05": "Reassign in-progress tasks",
  "wb-pm-t06": "Pause in-progress tasks",
  "wb-pm-t07": "Hand off overdue unstarted tasks",
  "wb-pm-t08": "Reassign the most urgent task",
};

export type WorkbenchTasks = {
  dir: string;
  tasks: G2OTask[];
  byId: Map<string, G2OTask>;
};

/** The fixture as loaded in one server: rows that exist there, and their keys. */
export type WorkbenchWorld = {
  /** WorkBench id -> row, only for rows the port imported. */
  fixture: Map<string, WbRow>;
  /** WorkBench id -> server key (e.g. `00000091` -> `G2O-96`). */
  idMap: Map<string, string>;
  /** Server key -> WorkBench id. */
  keyToId: Map<string, string>;
};

export function benchDir(): string {
  const configured = process.env.G2O_BENCH_DIR?.trim();
  if (configured) return resolve(configured);
  // The server runs from `mcpjam-inspector/`; the data sits at the repo root.
  return resolve(process.cwd(), "..", "examples", "evals", "g2o-bench");
}

function dataDir(): string {
  return join(benchDir(), "data", "workbench");
}

let cachedTasks: WorkbenchTasks | null = null;
const cachedWorlds = new Map<string, WorkbenchWorld>();

export function loadWorkbenchTasks(): WorkbenchTasks {
  if (cachedTasks) return cachedTasks;
  const tasks: G2OTask[] = readFileSync(join(dataDir(), "tasks_50.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as G2OTask);
  cachedTasks = {
    dir: benchDir(),
    tasks,
    byId: new Map(tasks.map((task) => [task.goal_id, task])),
  };
  return cachedTasks;
}

let cachedArchivedGoals: Map<string, G2OTask> | null = null;

/** Resolves pre-truncation goal definitions from `dataset_v2_archive/goals.jsonl` for historical re-scoring. */
export function loadArchivedGoal(goalId: string, family?: string): G2OTask | undefined {
  if (!cachedArchivedGoals) {
    cachedArchivedGoals = new Map();
    const archivePath = join(benchDir(), "data", "dataset_v2_archive", "goals.jsonl");
    if (existsSync(archivePath)) {
      for (const line of readFileSync(archivePath, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const task = JSON.parse(line) as G2OTask;
        cachedArchivedGoals.set(task.goal_id, task);
      }
    }
  }
  const found = cachedArchivedGoals.get(goalId);
  if (!found) return undefined;
  return !family || found.family === family ? found : undefined;
}

/** Loads the fixture with the id map of one port (`id_map_<port>.json`). */
export function loadWorkbenchWorld(idMapFile: string): WorkbenchWorld {
  const cached = cachedWorlds.get(idMapFile);
  if (cached) return cached;
  const fixtureFile = JSON.parse(
    readFileSync(join(dataDir(), "fixture.json"), "utf8"),
  ) as { tasks: WbRow[] };
  const idMapJson = JSON.parse(
    readFileSync(join(dataDir(), idMapFile), "utf8"),
  ) as { id_map: Record<string, string> };
  const idMap = new Map(Object.entries(idMapJson.id_map));
  const world: WorkbenchWorld = {
    fixture: new Map(
      fixtureFile.tasks
        .filter((row) => idMap.has(row.task_id))
        .map((row) => [row.task_id, row]),
    ),
    idMap,
    keyToId: new Map([...idMap].map(([id, key]) => [key, id])),
  };
  cachedWorlds.set(idMapFile, world);
  return world;
}

export function peopleIn(task: G2OTask): Set<string> {
  const text = task.turns.join(" ").toLowerCase();
  return new Set(
    PEOPLE.filter((person) => new RegExp(`\\b${person}\\b`).test(text)),
  );
}

/** Whether a task's ground truth changes the workspace (an edit, create or delete). */
export function changesData(task: G2OTask): boolean {
  const diff = stateDiffOf(task);
  return Object.keys(diff.changed).length > 0 || diff.created.length > 0 || diff.deleted.length > 0;
}

/**
 * Splits tasks into waves. A task that changes data runs alone, so its writes,
 * end-state check and reset never mix with another session's. Read-only tasks
 * share a wave when no two name the same person.
 */
export function planWorkbenchWaves(tasks: G2OTask[]): string[][] {
  const ordered = [...tasks].sort(
    (a, b) =>
      peopleIn(b).size - peopleIn(a).size || a.goal_id.localeCompare(b.goal_id),
  );
  const waves: Array<{ people: Set<string>; solo: boolean; ids: string[] }> = [];
  for (const task of ordered) {
    const people = peopleIn(task);
    if (changesData(task)) {
      waves.push({ people, solo: true, ids: [task.goal_id] });
      continue;
    }
    const wave = waves.find((w) => !w.solo && ![...people].some((p) => w.people.has(p)));
    if (wave) {
      people.forEach((p) => wave.people.add(p));
      wave.ids.push(task.goal_id);
    } else {
      waves.push({ people, solo: false, ids: [task.goal_id] });
    }
  }
  return waves.map((w) => w.ids.sort());
}

export function firstName(email: string): string {
  return email.split(".")[0] ?? email;
}
