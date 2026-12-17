import { useCallback } from "react";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";

/** Adds and removes Compare lanes, from the client picker or a lane's header. */
export function useCompareLaneSelection({
  paneIds,
  activeLocalAgents,
  onAdditionalPaneCountChange,
  onRemovePane,
  clearPanes,
  onComparingChange,
}: {
  /** The client and environment panes, without local agents. */
  paneIds: readonly string[];
  activeLocalAgents: readonly LocalAgentComparisonController[];
  onAdditionalPaneCountChange: (count: number) => void;
  onRemovePane: (paneId: string) => void;
  clearPanes: () => void;
  onComparingChange: (comparing: boolean) => void;
}) {
  const setLocalAgentSelected = useCallback(
    (local: LocalAgentComparisonController, selected: boolean) => {
      const others = activeLocalAgents.filter(
        (other) => other !== local,
      ).length;
      const nextAdditional = others + Number(selected);
      onAdditionalPaneCountChange(nextAdditional);
      local.setEnabled(selected);
      if (nextAdditional === 0 && paneIds.length === 0) clearPanes();
      onComparingChange(selected || others > 0 || paneIds.length > 1);
    },
    [
      activeLocalAgents,
      clearPanes,
      onAdditionalPaneCountChange,
      onComparingChange,
      paneIds,
    ],
  );

  const closeLane = useCallback(
    (laneId: string) => {
      const local = activeLocalAgents.find(
        (entry) => entry.agent.laneId === laneId,
      );
      if (local) {
        setLocalAgentSelected(local, false);
        return;
      }
      const paneId = paneIds.find((id) => `host:${id}` === laneId);
      if (!paneId) return;
      onRemovePane(paneId);
      onComparingChange(paneIds.length - 1 + activeLocalAgents.length > 1);
    },
    [
      activeLocalAgents,
      onComparingChange,
      onRemovePane,
      paneIds,
      setLocalAgentSelected,
    ],
  );

  return { setLocalAgentSelected, closeLane };
}
