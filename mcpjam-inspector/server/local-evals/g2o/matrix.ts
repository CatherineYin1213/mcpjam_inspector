import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod/v4";
import { benchDir } from "../../g2o-swarm/datasets/workbench.js";
import { listSuites } from "../../g2o-swarm/suites.js";
import type { Suite } from "../../g2o-swarm/suite.js";
import type { G2OTask } from "../../g2o-swarm/types.js";

const taskSchema = z.object({
  task_id: z.string(),
  goal_id: z.string(),
  split: z.enum(["main", "extended", "authored"]),
  benchmark: z.string(),
  server: z.string(),
});

type Entry = z.infer<typeof taskSchema>;
export type Assignment = { suite: Suite; task: G2OTask; entry: Entry };

export const splits = ["main", "extended", "authored", "all"];
// Stable across machines and clients. A missing credential must not change the experiment.
const defaults = [
  "workbench-linear",
  "mcpmark-postgres-neon",
  "workbench-crm-gsheets",
  "workbench-finance-stripe",
  "litsearch-arxiv",
  "web-search-exa",
  "authored-excalidraw",
];

export function taskServer(suite: Suite, task: G2OTask) {
  const environment = suite.info.environment.id;
  if (environment === "comm") {
    const server = task.servers?.join("+");
    if (!server)
      throw new Error("Missing communication server for " + task.goal_id);
    return server;
  }
  if (environment === "linear-wb") return "linear_wb";
  return environment.replace(/-wb$|-mcpmark$|^mcpmark-/g, "");
}

export function publishedTasks() {
  const text = readFileSync(
    join(benchDir(), "data", "dataset_v2", "tasks.jsonl"),
    "utf8",
  );
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => taskSchema.parse(JSON.parse(line)));
}

/** Join the published tasks with the executable suites, failing on both missing
 * and extra rows. Gmail + Calendar is one joint task, not a choice of servers. */
export function assignments(
  suites: Suite[] = listSuites(),
  tasks = publishedTasks(),
): Assignment[] {
  const byId = new Map<string, { suite: Suite; task: G2OTask }>();
  for (const suite of suites) {
    for (const task of suite.tasks()) {
      const id = task.goal_id + "@" + taskServer(suite, task);
      if (byId.has(id)) throw new Error("Duplicate registered task: " + id);
      byId.set(id, { suite, task });
    }
  }
  const matched = tasks.map((entry) => {
    const pair = byId.get(entry.task_id);
    if (
      !pair ||
      pair.suite.info.split !== entry.split ||
      entry.task_id !== entry.goal_id + "@" + entry.server ||
      pair.task.source.benchmark !== entry.benchmark
    ) {
      throw new Error(
        "Missing, duplicate or mismatched dataset_v2 task: " + entry.task_id,
      );
    }
    byId.delete(entry.task_id);
    return { ...pair, entry };
  });
  if (byId.size)
    throw new Error(
      "Unpublished task in registered suites: " + byId.keys().next().value,
    );
  return matched;
}

export function routeTasks(options: {
  split: string;
  allServers: boolean;
  prefer: string[];
  dataset?: string;
  goals: Set<string>;
  server?: string;
}) {
  const { split, allServers, prefer, dataset, goals, server } = options;
  if (allServers && prefer.length)
    throw new Error("Use --prefer only for one server per goal.");
  const rows = assignments().filter(
    ({ entry }) =>
      (split === "all" || entry.split === split) &&
      (!dataset || entry.benchmark.toLowerCase() === dataset.toLowerCase()) &&
      (!server || entry.server === server) &&
      (!goals.size || goals.has(entry.goal_id)),
  );
  if (
    !rows.length ||
    (goals.size &&
      new Set(rows.map((r) => r.entry.goal_id)).size !== goals.size)
  ) {
    throw new Error(
      "The selected goals, dataset and server do not match this split.",
    );
  }
  const override = new Set<string>();
  for (const id of prefer) {
    const candidate = rows.find((r) => r.suite.info.id === id);
    if (!candidate)
      throw new Error("Unknown or unselected --prefer suite: " + id);
    if (override.has(candidate.suite.info.dataset.id))
      throw new Error("Choose one preferred suite per dataset.");
    override.add(candidate.suite.info.dataset.id);
  }
  if (allServers) return rows;
  const ranked = [...prefer, ...defaults];
  const rank = (r: Assignment) => {
    const index = ranked.indexOf(r.suite.info.id);
    return index < 0 ? ranked.length : index;
  };
  const chosen = new Map<string, Assignment>();
  for (const r of rows) {
    const previous = chosen.get(r.entry.goal_id);
    if (!previous || rank(r) < rank(previous)) chosen.set(r.entry.goal_id, r);
  }
  return [...chosen.values()];
}
