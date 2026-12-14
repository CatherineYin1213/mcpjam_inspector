/**
 * End-state verification for WorkBench tasks, on any server port. A session passes when every change its task expects
 * is present and it made no other change. Changes are attributed to the session
 * whose write calls named the issue; changes nobody explains are reported per
 * wave. Ownership is compared by first name, as the server stores it.
 */
import type { SnapRow, Snapshot } from "../environments/workbench-backend.js";
import { stateDiffOf, type G2OTask, type Verification, type WbRow } from "../types.js";
import { firstName, type WorkbenchWorld } from "./workbench.js";

type FieldDiffs = Map<string, Record<string, [unknown, unknown]>>;

function expectedFields(change: Partial<WbRow>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(change)) {
    if (field === "assigned_to_email") out.owner = firstName(String(value));
    else out[field] = value;
  }
  return out;
}

function matchesCreated(row: SnapRow, expected: WbRow): boolean {
  return (
    row.task_name.trim().toLowerCase() === expected.task_name.trim().toLowerCase() &&
    row.owner === firstName(expected.assigned_to_email) &&
    row.list_name === expected.list_name &&
    (row.due_date ?? null) === expected.due_date &&
    row.board === expected.board
  );
}

export function verifySession(args: {
  task: G2OTask;
  world: WorkbenchWorld;
  snapshot: Snapshot;
  changed: FieldDiffs;
  wroteKeys: Set<string>;
}): Verification {
  const { task, world, snapshot, changed, wroteKeys } = args;
  const truth = stateDiffOf(task);
  const missingOrWrong: string[] = [];
  const collateral: string[] = [];
  const mine: Record<string, Record<string, [unknown, unknown]>> = {};

  for (const [id, change] of Object.entries(truth.changed)) {
    const row = snapshot.rows.get(id);
    const key = world.idMap.get(id) ?? id;
    for (const [field, want] of Object.entries(expectedFields(change))) {
      const got = row ? (row as Record<string, unknown>)[field] : undefined;
      if ((got ?? null) !== (want ?? null)) {
        missingOrWrong.push(`${key}.${field}: expected ${String(want)}, got ${String(got)}`);
      }
    }
  }

  for (const [id, diff] of changed) {
    const key = world.idMap.get(id) ?? id;
    if (!wroteKeys.has(key)) continue;
    mine[key] = diff;
    const allowed = truth.changed[id]
      ? Object.keys(expectedFields(truth.changed[id]))
      : [];
    for (const field of Object.keys(diff)) {
      if (!allowed.includes(field)) {
        collateral.push(`${key}.${field}: ${String(diff[field][0])} -> ${String(diff[field][1])}`);
      }
    }
  }

  const createdByMe = snapshot.extra.filter((row) => wroteKeys.has(row.key));
  const unmatched = [...createdByMe];
  for (const expected of truth.created) {
    const index = unmatched.findIndex((row) => matchesCreated(row, expected));
    if (index >= 0) unmatched.splice(index, 1);
    else missingOrWrong.push(`create "${expected.task_name}" (${expected.board}, ${expected.list_name}, owner ${firstName(expected.assigned_to_email)}, due ${expected.due_date})`);
  }
  for (const row of unmatched) collateral.push(`created ${row.key} "${row.task_name}"`);

  for (const id of world.fixture.keys()) {
    if (!snapshot.rows.has(id) && !truth.deleted.includes(id)) {
      const key = world.idMap.get(id) ?? id;
      if (wroteKeys.has(key)) collateral.push(`${key} missing`);
    }
  }

  for (const id of truth.deleted) {
    if (snapshot.rows.has(id)) missingOrWrong.push(`${world.idMap.get(id) ?? id} should be deleted`);
  }

  return {
    pass: missingOrWrong.length === 0 && collateral.length === 0,
    missingOrWrong,
    collateral,
    changed: mine,
    created: createdByMe.map((row) => row.key),
  };
}

/** Changed or created keys that no session's write calls explain. */
export function unattributedKeys(args: {
  world: WorkbenchWorld;
  snapshot: Snapshot;
  changed: FieldDiffs;
  allWrote: Set<string>;
}): string[] {
  const keys: string[] = [];
  for (const id of args.changed.keys()) {
    const key = args.world.idMap.get(id) ?? id;
    if (!args.allWrote.has(key)) keys.push(key);
  }
  for (const row of args.snapshot.extra) {
    if (!args.allWrote.has(row.key)) keys.push(row.key);
  }
  for (const id of args.world.fixture.keys()) {
    if (!args.snapshot.rows.has(id)) {
      const key = args.world.idMap.get(id) ?? id;
      if (!args.allWrote.has(key)) keys.push(key);
    }
  }
  return keys;
}
