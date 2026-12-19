import { Plus } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import {
  ClientSelector,
  type ClientSelectorData,
} from "@/components/chat-v2/chat-input/client-selector";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";
import type { LocalAgentsController } from "@/hooks/use-local-agents";
import { MAX_COMPARE_PANES } from "@/lib/compare-panes";
import {
  localAgentCompareLaneStatus,
  localAgentLogo,
} from "@/lib/agent-sessions/local-agents";
import { AgentBar } from "./agent-bar";

/**
 * The Playground header's agent bar in local mode: one chip per installed
 * local agent, in the user's column order, and a + button opening the
 * client list, which also shows the agents that are not installed yet.
 */
export function LocalAgentBar({
  localAgents,
  onTurnOn,
  onPick,
  currentLaneId = null,
  picker,
  themeMode,
}: {
  localAgents: LocalAgentsController;
  onTurnOn: (local: LocalAgentComparisonController) => void;
  /** Shows one agent; absent when the bar does not pick. */
  onPick?: (laneId: string) => void;
  currentLaneId?: string | null;
  picker: ClientSelectorData;
  themeMode: "light" | "dark";
}) {
  const installed = (local: LocalAgentComparisonController) =>
    localAgents.installations?.some(
      (entry) => entry.id === local.agent.cli && entry.installed,
    ) ?? false;
  const agents = localAgents.ordered
    .filter((local) => local.available && (local.enabled || installed(local)))
    .map((local) => ({
      id: local.agent.laneId,
      label: local.agent.label,
      logoSrc: localAgentLogo(local.agent, themeMode),
      on: local.enabled,
      status: localAgentCompareLaneStatus({
        busy: local.busy,
        state: local.entry?.summary?.state,
        view: local.entry?.view,
      }),
      onTurnOn: () => onTurnOn(local),
      onPick: onPick ? () => onPick(local.agent.laneId) : undefined,
      current: local.agent.laneId === currentLaneId,
    }));
  return (
    <AgentBar
      agents={agents}
      max={MAX_COMPARE_PANES}
      addAgent={
        <ClientSelector
          {...picker}
          align="start"
          themeMode={themeMode}
          modalThemeMode={themeMode}
          triggerTooltip="Add agent"
          trigger={
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Add agent"
              className="size-8 border-dashed shadow-none"
            >
              <Plus className="size-4" />
            </Button>
          }
        />
      }
    />
  );
}
