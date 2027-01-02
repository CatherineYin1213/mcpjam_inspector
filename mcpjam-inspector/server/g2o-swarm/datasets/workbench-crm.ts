/**
 * WorkBench CRM (Databases: Neon, Supabase, Google Sheets; Finance: Stripe,
 * Paddle) as G2O `Suite` instances with deterministic end-state verification.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolSet } from "ai";
import {
  CRM_FIELDS,
  type CrmBackend,
  type CrmRow,
  type CrmSnapshot,
} from "../environments/crm-backends.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { CrmStateDiffTruth, G2OTask, Verification } from "../types.js";
import { benchDir, loadArchivedGoal } from "./workbench.js";

const CRM_LABELS: Record<string, string> = {
  "wb-crmdb-t01": "Update customer status",
  "wb-crmdb-t02": "Reassign customer owner",
  "wb-crmdb-t03": "Update follow-up date",
  "wb-crmdb-t04": "Create customer record",
  "wb-crmdb-t05": "Delete customer record",
  "wb-crmdb-t06": "Append customer notes",
  "wb-crmdb-t07": "Log customer contact",
  "wb-crmdb-t08": "Update customer email",
  "wb-crm-t01": "Update customer status",
  "wb-crm-t02": "Reassign customer owner",
  "wb-crm-t03": "Update follow-up date",
  "wb-crm-t04": "Create customer record",
  "wb-crm-t05": "Delete customer record",
  "wb-crm-t06": "Append customer notes",
  "wb-crm-t07": "Log customer contact",
  "wb-crm-t08": "Update customer email",
};

export function loadCrmTasks(subdir: "workbench_crm_db" | "workbench_crm"): G2OTask[] {
  return readFileSync(join(benchDir(), "data", subdir, "tasks.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as G2OTask);
}

export function loadCrmFixture(subdir: "workbench_crm_db" | "workbench_crm"): Map<string, CrmRow> {
  const parsed = JSON.parse(
    readFileSync(join(benchDir(), "data", subdir, "fixture.json"), "utf8"),
  ) as { customers: CrmRow[] };
  return new Map(parsed.customers.map((row) => [row.customer_id, row]));
}

export function diffCrmSnapshot(
  snapshot: CrmSnapshot,
  fixture: Map<string, CrmRow>,
): Map<string, Record<string, [unknown, unknown]>> {
  const changed = new Map<string, Record<string, [unknown, unknown]>>();
  for (const [id, base] of fixture) {
    const snap = snapshot.rows.get(id);
    if (!snap) continue;
    const diff: Record<string, [unknown, unknown]> = {};
    for (const field of CRM_FIELDS) {
      if ((base[field] ?? "") !== (snap[field] ?? "")) {
        diff[field] = [base[field], snap[field]];
      }
    }
    if (Object.keys(diff).length > 0) changed.set(id, diff);
  }
  return changed;
}

function crmCreatedMatches(
  actual: Partial<CrmRow>,
  expected: Record<string, string>,
): boolean {
  for (const [k, v] of Object.entries(expected)) {
    if (k === "customer_id" || !v) continue;
    const got = String((actual as Record<string, unknown>)[k] ?? "").trim().toLowerCase();
    if (got !== v.trim().toLowerCase()) return false;
  }
  return true;
}

export function verifyCrmSession(args: {
  task: G2OTask;
  fixture: Map<string, CrmRow>;
  snapshot: CrmSnapshot;
  changed: Map<string, Record<string, [unknown, unknown]>>;
  wroteKeys: Set<string>;
}): Verification {
  const { task, fixture, snapshot, changed } = args;
  const truth = task.ground_truth as CrmStateDiffTruth;
  const missingOrWrong: string[] = [];
  const collateral: string[] = [];
  const changedRecord: Record<string, Record<string, [unknown, unknown]>> = {};

  for (const [id, expectedFields] of Object.entries(truth.changed)) {
    const row = snapshot.rows.get(id);
    for (const [field, want] of Object.entries(expectedFields)) {
      const got = row ? (row as Record<string, unknown>)[field] : undefined;
      if (String(got ?? "") !== String(want ?? "")) {
        missingOrWrong.push(`${id}.${field}: expected "${want}", got "${String(got ?? "")}"`);
      }
    }
  }

  for (const [id, diff] of changed) {
    changedRecord[id] = diff;
    const allowed = Object.keys(truth.changed[id] ?? {});
    for (const field of Object.keys(diff)) {
      if (!allowed.includes(field)) {
        collateral.push(`${id}.${field}: "${String(diff[field][0])}" -> "${String(diff[field][1])}"`);
      }
    }
  }

  const extraFromRows: Array<Partial<CrmRow> & { key: string }> = [];
  for (const [id, row] of snapshot.rows) {
    if (!fixture.has(id)) {
      extraFromRows.push({ ...row, key: id || row.customer_name });
    }
  }
  const unmatched = [...snapshot.extra, ...extraFromRows];
  for (const exp of truth.created) {
    const idx = unmatched.findIndex((row) => crmCreatedMatches(row, exp));
    if (idx >= 0) unmatched.splice(idx, 1);
    else missingOrWrong.push(`create customer "${exp.customer_name ?? exp.customer_email ?? "new"}"`);
  }
  for (const extra of unmatched) {
    collateral.push(`created ${extra.key || extra.customer_name || "customer"}`);
  }

  for (const id of fixture.keys()) {
    if (!snapshot.rows.has(id) && !truth.deleted.includes(id)) {
      collateral.push(`${id} missing`);
    }
  }
  for (const id of truth.deleted) {
    if (snapshot.rows.has(id)) {
      missingOrWrong.push(`${id} should be deleted`);
    }
  }

  return {
    pass: missingOrWrong.length === 0 && collateral.length === 0,
    missingOrWrong,
    collateral,
    changed: changedRecord,
    created: snapshot.extra.map((r) => r.key || String(r.customer_name ?? "")),
  };
}

export function makeCrmSuite(backend: CrmBackend): Suite {
  const getTasks = () => loadCrmTasks(backend.datasetSubdir);
  const byId = () => new Map(getTasks().map((t) => [t.goal_id, t]));
  return {
    info: {
      id: backend.suiteId,
      label: `WorkBench CRM on ${backend.label}`,
      split: "main",
      dataset: { id: backend.datasetSubdir, label: backend.familyLabel },
      environment: { id: backend.id, label: backend.label },
      product: backend.product,
      userRole: "a sales operations manager at Atlas",
    },
    readiness: () => backend.readiness(),
    tasks: getTasks,
    task: (goalId) =>
      byId().get(goalId) ??
      loadArchivedGoal(goalId, backend.datasetSubdir === "workbench_crm" ? "finance" : "databases"),
    group: (task) => {
      const id = task.source.template_id ?? task.goal_id;
      return { id, label: CRM_LABELS[id] ?? id };
    },
    planWaves: (tasks) => [...tasks].sort((a, b) => a.goal_id.localeCompare(b.goal_id)).map((t) => [t.goal_id]),
    openingMessage: (task) =>
      `Context: ${task.context ?? "Today is Thursday, 2023-11-30."} ${backend.mappingText}\n\nRequest: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      `You are a helpful assistant with access to ${backend.product} through MCP tools. ` +
      "Use the tools to perform the requested CRM operation accurately.",
    async open(): Promise<SuiteSession> {
      const fixture = loadCrmFixture(backend.datasetSubdir);
      let manager = backend.createManager();
      return {
        async tools() {
          if (backend.refreshManager) {
            manager = await backend.refreshManager(manager);
          }
          return (await manager.getToolsForAiSdk([backend.serverId])) as ToolSet;
        },
        async prepare() {
          const snap = await backend.snapshot();
          const changed = diffCrmSnapshot(snap, fixture);
          if (changed.size > 0 || snap.extra.length > 0 || snap.rows.size < fixture.size) {
            await backend.reset();
          }
        },
        writtenKeys: (name, args, output) => backend.writtenKeys(name, args, output),
        async verifyWave(sessions) {
          const snapshot = await backend.snapshot();
          const changed = diffCrmSnapshot(snapshot, fixture);
          const verifications = sessions.map(({ task, wroteKeys }) =>
            verifyCrmSession({ task, fixture, snapshot, changed, wroteKeys }),
          );
          return { verifications, unattributed: [] };
        },
        reset: () => backend.reset(),
        async close() {
          await manager.disconnectAllServers();
        },
      };
    },
  };
}
