import { useCallback, useState } from "react";
import type { PlaygroundView } from "@/components/playground/playground-view-toggle";

interface ViewAgent {
  agent: { laneId: string };
}

/**
 * Local mode's Focus | Compare view. Compare shows every agent that is on;
 * Focus shows one, the picked lane or else the first. Call `onTurnedOn` for
 * every agent turned on, from a chip or the agent list: in Focus it is the
 * one shown.
 */
export function usePlaygroundView({
  localAgentsOnly,
  active,
  selectedLaneId,
  setSelectedLaneId,
}: {
  localAgentsOnly: boolean;
  /** The agents that are on, in column order. */
  active: readonly ViewAgent[];
  selectedLaneId: string | null;
  setSelectedLaneId: (laneId: string) => void;
}) {
  const [view, setView] = useState<PlaygroundView>("compare");
  const focusView = localAgentsOnly && view === "focus";
  const focusedLaneId = focusView
    ? ((active.find((local) => local.agent.laneId === selectedLaneId) ??
        active[0])?.agent.laneId ?? null)
    : null;
  const onTurnedOn = useCallback(
    (laneId: string) => {
      if (focusView) setSelectedLaneId(laneId);
    },
    [focusView, setSelectedLaneId],
  );
  return { view, setView, focusView, focusedLaneId, onTurnedOn };
}
