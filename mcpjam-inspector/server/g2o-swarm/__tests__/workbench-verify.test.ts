import { describe, it, expect } from "vitest";
import { diffFromFixture } from "../datasets/workbench-suite.js";
import { unattributedKeys, verifySession } from "../datasets/workbench-verify.js";
import type { WorkbenchWorld } from "../datasets/workbench.js";
import type { SnapRow, Snapshot } from "../environments/workbench-backend.js";
import type { G2OTask, StateDiffTruth, WbRow } from "../types.js";

function makeWorld(): WorkbenchWorld {
  const row0: WbRow = {
    task_id: "00000000",
    task_name: "Fix login",
    assigned_to_email: "aisha.chen@atlas.com",
    list_name: "Backlog",
    due_date: "2023-12-01",
    board: "Back end",
  };
  const row1: WbRow = {
    task_id: "00000001",
    task_name: "Build header",
    assigned_to_email: "yuki.tanaka@atlas.com",
    list_name: "In Progress",
    due_date: "2023-12-05",
    board: "Front end",
  };
  return {
    fixture: new Map([
      ["00000000", row0],
      ["00000001", row1],
    ]),
    idMap: new Map([
      ["00000000", "KEY-1"],
      ["00000001", "KEY-2"],
    ]),
    keyToId: new Map([
      ["KEY-1", "00000000"],
      ["KEY-2", "00000001"],
    ]),
  };
}

function makeSnapshot(overrides?: Partial<Record<"00000000" | "00000001", Partial<SnapRow> | null>>, extra: SnapRow[] = []): Snapshot {
  const base0: SnapRow = {
    key: "KEY-1",
    task_name: "Fix login",
    owner: "aisha",
    list_name: "Backlog",
    due_date: "2023-12-01",
    board: "Back end",
  };
  const base1: SnapRow = {
    key: "KEY-2",
    task_name: "Build header",
    owner: "yuki",
    list_name: "In Progress",
    due_date: "2023-12-05",
    board: "Front end",
  };
  const rows = new Map<string, SnapRow>();
  if (overrides?.["00000000"] !== null) {
    rows.set("00000000", { ...base0, ...overrides?.["00000000"] });
  }
  if (overrides?.["00000001"] !== null) {
    rows.set("00000001", { ...base1, ...overrides?.["00000001"] });
  }
  return { rows, extra };
}

function makeTask(partial: Partial<G2OTask> & { ground_truth?: Partial<StateDiffTruth> }): G2OTask {
  return {
    goal_id: partial.goal_id ?? "t-1",
    source: partial.source ?? { benchmark: "WorkBench", license: "MIT", template_id: "wb-pm-t01" },
    type: partial.type ?? "mutate",
    turns: partial.turns ?? ["Do task"],
    ground_truth: {
      kind: "state_diff",
      changed: partial.ground_truth?.changed ?? {},
      created: partial.ground_truth?.created ?? [],
      deleted: partial.ground_truth?.deleted ?? [],
    },
  };
}

describe("workbench verification", () => {
  it("passes when expected fields match and no collateral edits exist", () => {
    const world = makeWorld();
    const snapshot = makeSnapshot({ "00000000": { list_name: "In Progress" } });
    const changed = diffFromFixture(snapshot, world);
    const task = makeTask({ ground_truth: { changed: { "00000000": { list_name: "In Progress" } } } });

    const result = verifySession({
      task,
      world,
      snapshot,
      changed,
      wroteKeys: new Set(["KEY-1"]),
    });
    expect(result.pass).toBe(true);
    expect(result.missingOrWrong).toEqual([]);
    expect(result.collateral).toEqual([]);
    expect(result.changed).toEqual({ "KEY-1": { list_name: ["Backlog", "In Progress"] } });
  });

  it("reports missingOrWrong when expected change is absent or wrong", () => {
    const world = makeWorld();
    const snapshot = makeSnapshot();
    const changed = diffFromFixture(snapshot, world);
    const task = makeTask({ ground_truth: { changed: { "00000000": { list_name: "In Progress" } } } });

    const result = verifySession({ task, world, snapshot, changed, wroteKeys: new Set() });
    expect(result.pass).toBe(false);
    expect(result.missingOrWrong).toEqual(["KEY-1.list_name: expected In Progress, got Backlog"]);
  });

  it("reports collateral changes on target fields and unrelated rows (wb-pm-021 style)", () => {
    const world = makeWorld();
    const snapshot = makeSnapshot({
      "00000000": { list_name: "In Progress", due_date: "2023-12-09" },
      "00000001": { list_name: "Completed" },
    });
    const changed = diffFromFixture(snapshot, world);

    // Mutating task with unexpected extra field + extra unrelated row
    const mutTask = makeTask({ ground_truth: { changed: { "00000000": { list_name: "In Progress" } } } });
    const mutRes = verifySession({
      task: mutTask,
      world,
      snapshot,
      changed,
      wroteKeys: new Set(["KEY-1", "KEY-2"]),
    });
    expect(mutRes.pass).toBe(false);
    expect(mutRes.collateral).toEqual([
      "KEY-1.due_date: 2023-12-01 -> 2023-12-09",
      "KEY-2.list_name: In Progress -> Completed",
    ]);

    // No-op task passes when untouched, fails when agent mutated a row
    const noopTask = makeTask({ goal_id: "wb-pm-021", type: "negative_noop" });
    expect(
      verifySession({
        task: noopTask,
        world,
        snapshot: makeSnapshot(),
        changed: new Map(),
        wroteKeys: new Set(),
      }).pass,
    ).toBe(true);

    const noopFail = verifySession({
      task: noopTask,
      world,
      snapshot: makeSnapshot({ "00000000": { list_name: "In Progress" } }),
      changed: diffFromFixture(makeSnapshot({ "00000000": { list_name: "In Progress" } }), world),
      wroteKeys: new Set(["KEY-1"]),
    });
    expect(noopFail.pass).toBe(false);
    expect(noopFail.collateral).toEqual(["KEY-1.list_name: Backlog -> In Progress"]);
  });

  it("matches created issues case-insensitively and flags unexpected created issues", () => {
    const world = makeWorld();
    const createdRow: SnapRow = {
      key: "KEY-99",
      task_name: "  new api task ",
      owner: "aisha",
      list_name: "Backlog",
      due_date: "2023-12-10",
      board: "Back end",
    };
    const extraUnexpected: SnapRow = {
      key: "KEY-100",
      task_name: "Stray issue",
      owner: "yuki",
      list_name: "Backlog",
      due_date: "2023-12-11",
      board: "Design",
    };
    const snapshot = makeSnapshot(undefined, [createdRow, extraUnexpected]);
    const task = makeTask({
      ground_truth: {
        created: [
          {
            task_id: "new",
            task_name: "New API Task",
            assigned_to_email: "aisha.chen@atlas.com",
            list_name: "Backlog",
            due_date: "2023-12-10",
            board: "Back end",
          },
        ],
      },
    });

    const passRes = verifySession({
      task,
      world,
      snapshot: makeSnapshot(undefined, [createdRow]),
      changed: new Map(),
      wroteKeys: new Set(["KEY-99"]),
    });
    expect(passRes.pass).toBe(true);
    expect(passRes.created).toEqual(["KEY-99"]);

    const extraRes = verifySession({
      task,
      world,
      snapshot,
      changed: new Map(),
      wroteKeys: new Set(["KEY-99", "KEY-100"]),
    });
    expect(extraRes.pass).toBe(false);
    expect(extraRes.collateral).toEqual(['created KEY-100 "Stray issue"']);
  });

  it("handles expected deletions and flags missing non-deleted fixture rows as collateral", () => {
    const world = makeWorld();
    const missingRow0 = makeSnapshot({ "00000000": null });

    const delTask = makeTask({ ground_truth: { deleted: ["00000000"] } });
    expect(
      verifySession({
        task: delTask,
        world,
        snapshot: missingRow0,
        changed: new Map(),
        wroteKeys: new Set(["KEY-1"]),
      }).pass,
    ).toBe(true);

    const notDeletedRes = verifySession({
      task: delTask,
      world,
      snapshot: makeSnapshot(),
      changed: new Map(),
      wroteKeys: new Set(),
    });
    expect(notDeletedRes.pass).toBe(false);
    expect(notDeletedRes.missingOrWrong).toEqual(["KEY-1 should be deleted"]);

    // Regression: missing non-deleted row attributed to session's wroteKeys must fail as collateral
    const noopTask = makeTask({ type: "negative_noop" });
    const missingCollateral = verifySession({
      task: noopTask,
      world,
      snapshot: missingRow0,
      changed: new Map(),
      wroteKeys: new Set(["KEY-1"]),
    });
    expect(missingCollateral.pass).toBe(false);
    expect(missingCollateral.collateral).toEqual(["KEY-1 missing"]);
  });

  it("reports unattributed changed, created, and missing fixture rows", () => {
    const world = makeWorld();
    const snapshot = makeSnapshot(
      { "00000000": null, "00000001": { list_name: "Completed" } },
      [
        {
          key: "KEY-200",
          task_name: "Mystery",
          owner: "aisha",
          list_name: "Backlog",
          due_date: null,
          board: "Back end",
        },
      ],
    );
    const changed = diffFromFixture(snapshot, world);
    expect(
      unattributedKeys({
        world,
        snapshot,
        changed,
        allWrote: new Set(),
      }).sort(),
    ).toEqual(["KEY-1", "KEY-2", "KEY-200"]);

    expect(
      unattributedKeys({
        world,
        snapshot,
        changed,
        allWrote: new Set(["KEY-1", "KEY-2", "KEY-200"]),
      }),
    ).toEqual([]);
  });
});
