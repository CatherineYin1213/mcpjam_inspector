import { useCallback, useMemo } from "react";
import type { BroadcastChatTurnRequest } from "@/components/chat-v2/multi-model-chat-card";
import {
  useLocalAgentComparison,
  type LocalAgentComparisonController,
} from "@/hooks/use-local-agent-comparison";
import {
  CLAUDE_AGENT,
  COPILOT_AGENT,
} from "@/lib/agent-sessions/local-agents";

export interface LocalAgentsController {
  /** One controller per agent, selected or not, in the order they are offered. */
  agents: readonly LocalAgentComparisonController[];
  /** The agents that hold a Compare pane right now. */
  active: readonly LocalAgentComparisonController[];
  available: boolean;
  enabled: boolean;
  /** Every selected agent is connected, running and idle. */
  ready: boolean;
  busy: boolean;
  notices: readonly string[];
  /** Send one turn to every selected agent; false when any could not take it. */
  send: (request: Omit<BroadcastChatTurnRequest, "id">) => boolean;
  stop: () => void;
  clear: () => void;
  disableAll: () => void;
}

/**
 * Every local agent that can take a Compare pane. The hooks are called in a
 * fixed order, and each one counts the panes already taken before it, so the
 * grid never holds more than three.
 */
export function useLocalAgents(
  projectId: string,
  allowed: boolean,
  paneCount: number,
): LocalAgentsController {
  const copilot = useLocalAgentComparison(
    COPILOT_AGENT,
    projectId,
    allowed,
    paneCount,
  );
  const claude = useLocalAgentComparison(
    CLAUDE_AGENT,
    projectId,
    allowed,
    paneCount + Number(copilot.enabled),
  );
  const agents = useMemo(() => [copilot, claude], [claude, copilot]);
  const active = useMemo(
    () => agents.filter((agent) => agent.enabled),
    [agents],
  );

  const send = useCallback(
    (request: Omit<BroadcastChatTurnRequest, "id">): boolean => {
      // An agent that cannot take the turn fails before any other is sent to.
      const stuck = [copilot, claude].filter(
        (agent) => agent.enabled && !agent.ready,
      );
      const rest = [copilot, claude].filter((agent) => !stuck.includes(agent));
      for (const agent of [...stuck, ...rest]) {
        if (!agent.send(request)) return false;
      }
      return true;
    },
    [claude, copilot],
  );
  const stop = useCallback(() => {
    copilot.stop();
    claude.stop();
  }, [claude, copilot]);
  const clear = useCallback(() => {
    if (copilot.enabled) copilot.clear();
    if (claude.enabled) claude.clear();
  }, [claude, copilot]);
  const disableAll = useCallback(() => {
    copilot.setEnabled(false);
    claude.setEnabled(false);
  }, [claude, copilot]);

  return useMemo(
    () => ({
      agents,
      active,
      available: agents.some((agent) => agent.available),
      enabled: active.length > 0,
      ready: active.every((agent) => agent.ready),
      busy: active.some((agent) => agent.busy),
      notices: active.flatMap((agent) => (agent.notice ? [agent.notice] : [])),
      send,
      stop,
      clear,
      disableAll,
    }),
    [active, agents, clear, disableAll, send, stop],
  );
}
