import { useCallback } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * The order the user dragged the local agents' columns into, per project, as
 * lane ids. Agents it doesn't name keep their default place after the others.
 */
interface LocalAgentOrderState {
  projects: Record<string, string[]>;
  setOrder: (projectId: string, laneIds: readonly string[]) => void;
}

export const useLocalAgentOrderStore = create<LocalAgentOrderState>()(
  persist(
    (set) => ({
      projects: {},
      setOrder: (projectId, laneIds) =>
        set((state) => ({
          projects: { ...state.projects, [projectId]: [...laneIds] },
        })),
    }),
    { name: "mcpjam-local-agent-order" },
  ),
);

const NO_ORDER: readonly string[] = [];

export function useLocalAgentOrder(projectId: string) {
  const order = useLocalAgentOrderStore(
    (state) => state.projects[projectId] ?? NO_ORDER,
  );
  const save = useLocalAgentOrderStore((state) => state.setOrder);
  const setOrder = useCallback(
    (laneIds: readonly string[]) => save(projectId, laneIds),
    [projectId, save],
  );
  return { order, setOrder };
}

/** The items the order names, in its order, then the rest as they were. */
export function sortByLaneOrder<T>(
  items: readonly T[],
  order: readonly string[],
  laneId: (item: T) => string,
): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  const ranked = items.filter((item) => rank.has(laneId(item)));
  ranked.sort((a, b) => rank.get(laneId(a))! - rank.get(laneId(b))!);
  return [...ranked, ...items.filter((item) => !rank.has(laneId(item)))];
}
