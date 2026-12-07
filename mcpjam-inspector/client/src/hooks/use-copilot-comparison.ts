import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { BroadcastChatTurnRequest } from "@/components/chat-v2/multi-model-chat-card";
import { useAgentSessionsAvailable } from "@/hooks/useAgentSessionsAvailable";
import {
  getAgentSessionsStore,
  type AgentSessionEntry,
  type AgentSessionsStore,
} from "@/lib/agent-sessions/agent-sessions-store";
import { MAX_AGENT_PROMPT_CHARS } from "@/shared/agent-session-protocol";

interface LocalCopilotSelectionState {
  projects: Record<string, boolean>;
  sessions: Record<string, string | null>;
  select: (projectId: string, selected: boolean) => void;
  setSessionId: (projectId: string, sessionId: string | null) => void;
}

const useLocalCopilotSelection = create<LocalCopilotSelectionState>()(
  persist(
    (set) => ({
      projects: {},
      sessions: {},
      select: (projectId, selected) =>
        set((state) => ({
          projects: { ...state.projects, [projectId]: selected },
        })),
      setSessionId: (projectId, sessionId) =>
        set((state) => ({
          sessions: { ...state.sessions, [projectId]: sessionId },
        })),
    }),
    { name: "mcpjam-local-copilot-selection" },
  ),
);

export const COPILOT_LANE = {
  id: "local:copilot",
  label: "Copilot",
};

export interface CopilotComparisonController {
  available: boolean;
  enabled: boolean;
  setEnabled: (selected: boolean) => void;
  store: AgentSessionsStore;
  sessionId: string | null;
  setSessionId: (sessionId: string | null) => void;
  entry: AgentSessionEntry | null;
  ready: boolean;
  busy: boolean;
  notice: string | null;
  send: (request: Omit<BroadcastChatTurnRequest, "id">) => boolean;
  stop: () => void;
  clear: () => void;
}

/**
 * Local GitHub Copilot (`copilot --acp`) controller for the Playground Compare
 * grid. Runs over the project's local agent-sessions WebSocket and never sends
 * requests through the hosted model pipeline.
 */
export function useCopilotComparison(
  projectId: string,
  allowed: boolean,
  paneCount: number,
  suppliedStore?: AgentSessionsStore,
): CopilotComparisonController {
  const agentSessionsAvailable = useAgentSessionsAvailable();
  const available = allowed && agentSessionsAvailable;
  const saved = useLocalCopilotSelection(
    (state) => state.projects[projectId] ?? false,
  );
  const savedSessionId = useLocalCopilotSelection(
    (state) => state.sessions[projectId] ?? null,
  );
  const select = useLocalCopilotSelection((state) => state.select);
  const persistSessionId = useLocalCopilotSelection(
    (state) => state.setSessionId,
  );

  const enabled = available && saved && paneCount < 3;
  const store = useMemo(
    () => suppliedStore ?? getAgentSessionsStore(projectId),
    [projectId, suppliedStore],
  );
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [sendError, setSendError] = useState<string | null>(null);

  const entry = savedSessionId
    ? (snapshot.sessions[savedSessionId] ?? null)
    : null;
  const sessionState = entry?.view.state ?? entry?.summary?.state ?? null;
  const connected = snapshot.status.kind === "open";
  const ready =
    connected &&
    savedSessionId !== null &&
    sessionState === "running" &&
    !entry?.view.turnActive;
  const busy = enabled && Boolean(entry?.view.turnActive);

  const notice = enabled
    ? (sendError ??
      (!ready && !busy
        ? "Copilot is not ready. Connect and start a session in its pane, or remove it from the client selection. Your message will stay here."
        : null))
    : null;

  const setSessionId = useCallback(
    (sessionId: string | null) => {
      persistSessionId(projectId, sessionId);
      setSendError(null);
    },
    [persistSessionId, projectId],
  );

  const setEnabled = useCallback(
    (next: boolean) => {
      if (next && !available) return;
      if (!next && savedSessionId && sessionState && sessionState !== "stopped" && sessionState !== "crashed") {
        store.stop(savedSessionId);
      }
      select(projectId, next);
      setSendError(null);
    },
    [available, projectId, savedSessionId, select, sessionState, store],
  );

  const send = useCallback(
    (request: Omit<BroadcastChatTurnRequest, "id">): boolean => {
      if (!enabled) return true;
      if (
        request.files?.length ||
        request.prependMessages.length ||
        request.widgetModelContext?.length
      ) {
        setSendError(
          "Copilot currently accepts text messages. Remove attachments and added context, or remove Copilot from the selection, then send again.",
        );
        return false;
      }
      if (!request.text.trim() || request.text.length > MAX_AGENT_PROMPT_CHARS) {
        setSendError(
          `Copilot needs a text message of at most ${MAX_AGENT_PROMPT_CHARS} characters. Edit the message and send again.`,
        );
        return false;
      }
      if (!ready || !savedSessionId) {
        setSendError(
          "Couldn't send to Copilot. Check its connection and session, then send again. Your message will stay here.",
        );
        return false;
      }
      store.prompt(savedSessionId, request.text);
      setSendError(null);
      return true;
    },
    [enabled, ready, savedSessionId, store],
  );

  const stop = useCallback(() => {
    if (!savedSessionId || !entry?.view.turnActive) return;
    store.cancel(savedSessionId);
  }, [entry?.view.turnActive, savedSessionId, store]);

  const clear = useCallback(() => {
    if (savedSessionId && sessionState && sessionState !== "stopped" && sessionState !== "crashed") {
      store.stop(savedSessionId);
    }
    persistSessionId(projectId, null);
    setSendError(null);
  }, [persistSessionId, projectId, savedSessionId, sessionState, store]);

  return {
    available,
    enabled,
    setEnabled,
    store,
    sessionId: savedSessionId,
    setSessionId,
    entry,
    ready,
    busy,
    notice,
    send,
    stop,
    clear,
  };
}
