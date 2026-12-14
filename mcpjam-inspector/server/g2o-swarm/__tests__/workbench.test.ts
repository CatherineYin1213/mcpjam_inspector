import { describe, it, expect } from "vitest";
import { stateDiffOf } from "../types.js";
import {
  firstName,
  loadWorkbenchTasks,
  loadWorkbenchWorld,
  peopleIn,
  changesData,
  planWorkbenchWaves,
  TEMPLATE_LABELS,
} from "../datasets/workbench.js";

describe("workbench dataset helpers", () => {
  it("loads the 50-task subset covering all 8 templates including wb-pm-021 no-op", () => {
    const loaded = loadWorkbenchTasks();
    expect(loaded.tasks).toHaveLength(50);
    expect(loaded.byId.size).toBe(50);

    const templates = new Set(loaded.tasks.map((t) => t.source.template_id));
    expect(templates).toEqual(new Set(Object.keys(TEMPLATE_LABELS)));

    const noop = loaded.byId.get("wb-pm-021");
    expect(noop).toBeDefined();
    expect(noop?.type).toBe("negative_noop");
    const diff = stateDiffOf(noop!);
    expect(diff.changed).toEqual({});
    expect(diff.created).toEqual([]);
  });

  it("loads Linear and Jira worlds with 271 bijective fixture rows", () => {
    for (const idMapFile of ["id_map_linear_wb.json", "id_map_jira.json"]) {
      const world = loadWorkbenchWorld(idMapFile);
      expect(world.fixture.size).toBe(271);
      expect(world.idMap.size).toBe(271);
      expect(world.keyToId.size).toBe(271);
      for (const [id, key] of world.idMap) {
        expect(world.fixture.has(id)).toBe(true);
        expect(world.keyToId.get(key)).toBe(id);
      }
    }
  });

  it("extracts people case-insensitively on word boundaries and parses first names", () => {
    const { tasks } = loadWorkbenchTasks();
    const aishaTask = tasks.find((t) => t.goal_id === "wb-pm-021")!;
    expect(peopleIn(aishaTask)).toEqual(new Set(["aisha"]));

    expect(firstName("aisha.chen@atlas.com")).toBe("aisha");
    expect(firstName("yuki")).toBe("yuki");
  });

  it("runs each data-changing task alone and groups read-only tasks by person", () => {
    const { tasks } = loadWorkbenchTasks();
    const waves = planWorkbenchWaves(tasks);
    const byId = new Map(tasks.map((t) => [t.goal_id, t]));

    const flat = waves.flat();
    expect(flat).toHaveLength(tasks.length);
    expect(new Set(flat).size).toBe(tasks.length);

    const writers = tasks.filter(changesData);
    expect(writers.length).toBeGreaterThan(0);
    for (const wave of waves) {
      expect(wave).toEqual([...wave].sort());
      if (wave.some((id) => changesData(byId.get(id)!))) {
        expect(wave).toHaveLength(1);
        continue;
      }
      const seenPeople = new Set<string>();
      for (const id of wave) {
        for (const person of peopleIn(byId.get(id)!)) {
          expect(seenPeople.has(person)).toBe(false);
          seenPeople.add(person);
        }
      }
    }
    expect(waves.filter((w) => w.length === 1 && changesData(byId.get(w[0])!))).toHaveLength(
      writers.length,
    );

    // Planning is deterministic across runs.
    expect(planWorkbenchWaves(tasks)).toEqual(waves);
  });
});
