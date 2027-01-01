/**
 * WorkBench on any server port, as a `Suite`: the opening message is the
 * benchmark request verbatim after a context line (date + field mapping), and
 * grading is the benchmark's state diff against the fixture.
 */
import type { ToolSet } from "ai";
import type { MCPClientManager } from "@mcpjam/sdk";
import type { SnapRow, Snapshot, WorkbenchBackend } from "../environments/workbench-backend.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { G2OTask, WbRow } from "../types.js";
import {
  firstName,
  loadWorkbenchTasks,
  loadWorkbenchWorld,
  planWorkbenchWaves,
  TEMPLATE_LABELS,
  type WorkbenchWorld,
} from "./workbench.js";
import { unattributedKeys, verifySession } from "./workbench-verify.js";

const FIELDS = ["task_name", "owner", "list_name", "due_date", "board"] as const;
type FieldDiffs = Map<string, Record<string, [unknown, unknown]>>;

/** The fixture row in snapshot form, for comparison. */
function fixtureAsSnap(row: WbRow, key: string): SnapRow {
  return {
    key,
    task_name: row.task_name,
    owner: firstName(row.assigned_to_email),
    list_name: row.list_name,
    due_date: row.due_date,
    board: row.board,
  };
}

/** Field diffs between the fixture and a snapshot, per WorkBench id. */
export function diffFromFixture(snapshot: Snapshot, world: WorkbenchWorld): FieldDiffs {
  const changed: FieldDiffs = new Map();
  for (const [id, row] of world.fixture) {
    const snap = snapshot.rows.get(id);
    if (!snap) continue;
    const base = fixtureAsSnap(row, world.idMap.get(id) ?? id);
    const diff: Record<string, [unknown, unknown]> = {};
    for (const field of FIELDS) {
      if ((base[field] ?? null) !== (snap[field] ?? null)) {
        diff[field] = [base[field], snap[field]];
      }
    }
    if (Object.keys(diff).length) changed.set(id, diff);
  }
  return changed;
}

function restoreArgs(world: WorkbenchWorld, snapshot: Snapshot, ids: string[]) {
  return ids.flatMap((id) => {
    const row = world.fixture.get(id);
    const key = world.idMap.get(id);
    return row && key ? [{ key, row, current: snapshot.rows.get(id) }] : [];
  });
}

function openSession(backend: WorkbenchBackend, manager: MCPClientManager): SuiteSession {
  const world = loadWorkbenchWorld(backend.idMapFile);
  const reconnect = backend.reconnect;
  return {
    async tools() {
      return (await manager.getToolsForAiSdk([backend.serverId])) as ToolSet;
    },

    async prepare() {
      const start = await backend.snapshot(manager, world);
      if (start.rows.size < world.fixture.size) {
        throw new Error(
          `${backend.label} shows ${start.rows.size} of ${world.fixture.size} fixture issues. ` +
            "The credential may point at another workspace, or the fixture was not loaded.",
        );
      }
      if (start.extra.length) {
        throw new Error(
          `${backend.label} has issues that are not fixture rows (${start.extra
            .map((r) => r.key)
            .join(", ")}). Delete them first.`,
        );
      }
      const changed = diffFromFixture(start, world);
      if (!changed.size) return;
      const failed = await backend.restore(manager, restoreArgs(world, start, [...changed.keys()]));
      if (failed.length) {
        throw new Error(`Could not restore ${failed.join(", ")} to the fixture before the run.`);
      }
    },

    // The runner reloads the tools after this, so the agent uses the new connection too.
    ...(reconnect ? { prepareWave: () => reconnect(manager) } : {}),

    writtenKeys: (name, args, output) => backend.writtenKeys(name, args, output),

    async verifyWave(sessions) {
      const snapshot = await backend.snapshot(manager, world);
      const changed = diffFromFixture(snapshot, world);
      const allWrote = new Set<string>();
      const verifications = sessions.map(({ task, wroteKeys }) => {
        wroteKeys.forEach((key) => allWrote.add(key));
        return verifySession({ task, world, snapshot, changed, wroteKeys });
      });
      return { verifications, unattributed: unattributedKeys({ world, snapshot, changed, allWrote }) };
    },

    async reset() {
      const leftovers = new Set<string>();
      for (let attempt = 0; attempt < 2; attempt++) {
        const snapshot = await backend.snapshot(manager, world);
        const changed = diffFromFixture(snapshot, world);
        const extraKeys = snapshot.extra.map((row) => row.key);
        if (!changed.size && !extraKeys.length) break;
        const failed = await backend.restore(manager, restoreArgs(world, snapshot, [...changed.keys()]));
        const left = await backend.discard(manager, extraKeys);
        left.forEach((key) => leftovers.add(key));
        if (attempt === 1) failed.forEach((key) => leftovers.add(key));
      }
      return [...leftovers];
    },

    async close() {
      await manager.disconnectAllServers();
    },
  };
}

export function makeWorkbenchSuite(backend: WorkbenchBackend): Suite {
  const datasetServer =
    backend.id === "linear-wb" ? "linear_wb" : backend.id.replace(/-wb$/, "");
  const getTasks = () =>
    loadWorkbenchTasks().tasks.filter(
      (t) => !t.servers?.length || t.servers.includes(datasetServer),
    );
  return {
    info: {
      id: `workbench-${backend.id.replace(/-wb$/, "")}`,
      label: `WorkBench on ${backend.label}`,
      split: "main",
      dataset: {
        id: "workbench",
        label:
          datasetServer === "jira"
            ? "WorkBench (project management, 43 tasks)"
            : "WorkBench (project management, 50 tasks)",
      },
      environment: { id: backend.id, label: backend.label },
      product: backend.product,
      userRole: "a project manager at Atlas",
    },
    readiness: () => backend.readiness(),
    tasks: getTasks,
    // Keep all 50 WorkBench goal definitions resolvable so historical Jira runs can still be re-scored.
    task: (goalId) => loadWorkbenchTasks().byId.get(goalId),
    group: (task: G2OTask) => {
      const id = task.source.template_id ?? task.goal_id;
      return { id, label: TEMPLATE_LABELS[id] ?? id };
    },
    planWaves: planWorkbenchWaves,
    openingMessage: (task) =>
      `Context: ${task.context ?? "Today is Thursday, 2023-11-30."} ${backend.mappingText}\n\nRequest: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      `You are a helpful assistant with access to the user's ${backend.product} workspace through tools. ` +
      "Use the tools to do what the user asks.",
    async open() {
      return openSession(backend, backend.createManager());
    },
  };
}
