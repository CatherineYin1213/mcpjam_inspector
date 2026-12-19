import { useCallback, useMemo } from "react";
import { useLocalAgentAvailability } from "./use-local-agent-availability";
import { useAgentSessionsAvailable } from "./useAgentSessionsAvailable";
import type {
  AgentAvailability,
  AgentMcpServer,
} from "@/shared/agent-session-protocol";
import {
  useLocalAgentComparison,
  type LocalAgentComparisonController,
} from "@/hooks/use-local-agent-comparison";
import {
  ANTIGRAVITY_AGENT,
  CLAUDE_AGENT,
  CODEX_AGENT,
  COPILOT_AGENT,
  type LocalAgentDescriptor,
} from "@/lib/agent-sessions/local-agents";
import {
  sortByLaneOrder,
  useLocalAgentOrder,
} from "@/lib/agent-sessions/local-agent-order";

export interface LocalAgentsController {
  /** One controller per agent, selected or not, in the order they are offered. */
  agents: readonly LocalAgentComparisonController[];
  /** The agents that hold a Compare pane right now, in the user's order. */
  active: readonly LocalAgentComparisonController[];
  /** Every agent, in the order the user dragged their columns into. */
  ordered: readonly LocalAgentComparisonController[];
  /** Saves a new column order, as lane ids. */
  reorder: (laneIds: readonly string[]) => void;
  available: boolean;
  enabled: boolean;
  /** Every selected agent is connected, running and idle. */
  ready: boolean;
  busy: boolean;
  notices: readonly string[];
  installations: readonly AgentAvailability[] | undefined;
  detectionError: string | null;
  refreshInstallations: () => void;
  prepare: (
    mcpServers: readonly AgentMcpServer[],
    isCurrent: () => boolean,
    targetIds?: readonly string[],
    message?: LocalAgentsPrepareMessage,
  ) => Promise<readonly LocalAgentComparisonController[]>;
  stop: () => void;
  clear: () => void;
  disableAll: () => void;
}

/** The message a send starts the agents for. */
export interface LocalAgentsPrepareMessage {
  /** Shown in each agent's pane until its session echoes it. */
  text: string;
  /** Runs as each agent comes up, so a fast one need not wait for a slow one. */
  onReady: (agent: LocalAgentComparisonController) => void;
}

/**
 * Every local agent that can take a Compare pane. The hooks are called in a
 * fixed order, and each one counts the panes already taken before it, so the
 * grid never holds more than three. An installed agent is selected until the
 * user picks for the project, so the Playground opens on the local agents.
 * The first pick stores every agent the cap kept out as off.
 */
export function useLocalAgents(
  projectId: string,
  allowed: boolean,
  paneCount: number,
): LocalAgentsController {
  const agentSessionsAvailable = useAgentSessionsAvailable();
  const availability = useLocalAgentAvailability(
    allowed && agentSessionsAvailable,
  );
  const installed = (agent: LocalAgentDescriptor) =>
    availability.data?.some(
      (entry) => entry.id === agent.cli && entry.installed,
    ) ?? false;
  const codex = useLocalAgentComparison(
    CODEX_AGENT,
    projectId,
    allowed,
    paneCount,
    undefined,
    installed(CODEX_AGENT),
  );
  const copilot = useLocalAgentComparison(
    COPILOT_AGENT,
    projectId,
    allowed,
    paneCount + Number(codex.enabled),
    undefined,
    installed(COPILOT_AGENT),
  );
  const claude = useLocalAgentComparison(
    CLAUDE_AGENT,
    projectId,
    allowed,
    paneCount + Number(codex.enabled) + Number(copilot.enabled),
    undefined,
    installed(CLAUDE_AGENT),
  );
  const antigravity = useLocalAgentComparison(
    ANTIGRAVITY_AGENT,
    projectId,
    allowed,
    paneCount +
      Number(codex.enabled) +
      Number(copilot.enabled) +
      Number(claude.enabled),
    undefined,
    installed(ANTIGRAVITY_AGENT),
  );
  const agents = useMemo(() => {
    const list = [codex, copilot, claude, antigravity];
    // An agent selected by default but held back by the pane cap shows as off.
    // Any choice the user makes stores it as off, so freeing a pane never
    // brings in an agent they did not pick.
    return list.map((local) => ({
      ...local,
      setEnabled: (next: boolean) => {
        for (const other of list) {
          if (other !== local && other.capped) other.setEnabled(false);
        }
        local.setEnabled(next);
      },
    }));
  }, [antigravity, claude, codex, copilot]);
  const { order, setOrder: reorder } = useLocalAgentOrder(projectId);
  const ordered = useMemo(
    () => sortByLaneOrder(agents, order, (local) => local.agent.laneId),
    [agents, order],
  );
  const active = useMemo(
    () => ordered.filter((agent) => agent.enabled),
    [ordered],
  );

  const refreshInstallations = useCallback(() => {
    void availability.refetch();
  }, [availability.refetch]);
  const prepare = useCallback(
    async (
      mcpServers: readonly AgentMcpServer[],
      isCurrent: () => boolean,
      targetIds?: readonly string[],
      message?: LocalAgentsPrepareMessage,
    ) => {
      const targets = active.filter((agent) =>
        !targetIds || targetIds.includes(agent.agent.laneId),
      );
      const results = await Promise.all(targets.map(async (agent) => {
        const ready = await agent.prepare(mcpServers, isCurrent, message?.text);
        if (ready) message?.onReady(agent);
        return { agent, ready };
      }));
      return results.filter((result) => result.ready).map((result) => result.agent);
    },
    [active],
  );
  const stop = useCallback(() => {
    codex.stop();
    copilot.stop();
    claude.stop();
    antigravity.stop();
  }, [antigravity, claude, codex, copilot]);
  const clear = useCallback(() => {
    if (codex.enabled) codex.clear();
    if (copilot.enabled) copilot.clear();
    if (claude.enabled) claude.clear();
    if (antigravity.enabled) antigravity.clear();
  }, [antigravity, claude, codex, copilot]);
  const disableAll = useCallback(() => {
    codex.setEnabled(false);
    copilot.setEnabled(false);
    claude.setEnabled(false);
    antigravity.setEnabled(false);
  }, [antigravity, claude, codex, copilot]);

  return useMemo(
    () => ({
      agents,
      active,
      ordered,
      reorder,
      available: agents.some((agent) => agent.available),
      enabled: active.length > 0,
      ready: active.every((agent) => agent.ready),
      busy: active.some((agent) => agent.busy),
      installations: availability.data,
      detectionError: availability.error?.message ?? null,
      refreshInstallations,
      prepare,
      notices: active.flatMap((agent) => (agent.notice ? [agent.notice] : [])),
      stop,
      clear,
      disableAll,
    }),
    [active, agents, availability.data, availability.error, clear, disableAll, ordered, prepare, refreshInstallations, reorder, stop],
  );
}
