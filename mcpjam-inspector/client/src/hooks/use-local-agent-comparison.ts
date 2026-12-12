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
import type { LocalAgentDescriptor } from "@/lib/agent-sessions/local-agents";
import { MAX_AGENT_PROMPT_CHARS } from "@/shared/agent-session-protocol";
import type { AgentSessionState } from "@/shared/agent-session-trace";

interface LocalAgentSelectionState {
  projects: Record<string, boolean>;
  sessions: Record<string, string | null>;
  /** Per project: settings chosen for the next session, by setting id. */
  startChoices: Record<string, Record<string, string>>;
  select: (projectId: string, selected: boolean) => void;
  setSessionId: (projectId: string, sessionId: string | null) => void;
  setStartChoice: (
    projectId: string,
    id: string,
    value: string | null,
  ) => void;
}

const selectionStores = new Map<
  string,
  ReturnType<typeof createSelectionStore>
>();

function createSelectionStore(storageKey: string) {
  return create<LocalAgentSelectionState>()(
    persist(
      (set) => ({
        projects: {},
        sessions: {},
        startChoices: {},
        select: (projectId, selected) =>
          set((state) => ({
            projects: { ...state.projects, [projectId]: selected },
          })),
        setSessionId: (projectId, sessionId) =>
          set((state) => ({
            sessions: { ...state.sessions, [projectId]: sessionId },
          })),
        setStartChoice: (projectId, id, value) =>
          set((state) => {
            const current = { ...(state.startChoices[projectId] ?? {}) };
            if (value === null) delete current[id];
            else current[id] = value;
            return {
              startChoices: { ...state.startChoices, [projectId]: current },
            };
          }),
      }),
      { name: storageKey },
    ),
  );
}

/** One persisted selection store per agent, created on first use. */
function selectionStoreFor(agent: LocalAgentDescriptor) {
  let store = selectionStores.get(agent.selectionStorageKey);
  if (!store) {
    store = createSelectionStore(agent.selectionStorageKey);
    selectionStores.set(agent.selectionStorageKey, store);
  }
  return store;
}

const NO_CHOICES: Readonly<Record<string, string>> = {};

/** What keeps an agent from taking the turn, and where to fix it. */
export function notReadyNotice(
  label: string,
  connected: boolean,
  sessionId: string | null,
  state: AgentSessionState | null,
): string {
  const keep = "Your message will stay here.";
  if (!connected) {
    return `${label} isn't connected. Connect it in its pane, or remove it from the client selection. ${keep}`;
  }
  if (!sessionId) {
    return `${label} has no session. Start one in its pane, or remove it from the client selection. ${keep}`;
  }
  if (state === "stopped" || state === "crashed") {
    return `${label}'s session ended. Reconnect it in its pane, or remove it from the client selection. ${keep}`;
  }
  if (state === "awaiting_approval") {
    return `${label} is waiting for an approval. Answer it in its pane, then send again. ${keep}`;
  }
  return `${label} is still starting. Send again when its pane shows Ready. ${keep}`;
}

export interface LocalAgentComparisonController {
  agent: LocalAgentDescriptor;
  available: boolean;
  enabled: boolean;
  setEnabled: (selected: boolean) => void;
  store: AgentSessionsStore;
  sessionId: string | null;
  /** Settings chosen for the next session, by setting id. */
  startChoices: Readonly<Record<string, string>>;
  setStartChoice: (id: string, value: string | null) => void;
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
 * Controller for one local coding agent in the Playground Compare grid. Runs
 * over the project's local agent-sessions WebSocket and never sends requests
 * through the hosted model pipeline.
 */
export function useLocalAgentComparison(
  agent: LocalAgentDescriptor,
  projectId: string,
  allowed: boolean,
  paneCount: number,
  suppliedStore?: AgentSessionsStore,
): LocalAgentComparisonController {
  const agentSessionsAvailable = useAgentSessionsAvailable();
  const available =
    allowed &&
    (agentSessionsAvailable ||
      import.meta.env.VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED === "true");
  const useSelection = selectionStoreFor(agent);
  const saved = useSelection((state) => state.projects[projectId] ?? false);
  const savedSessionId = useSelection(
    (state) => state.sessions[projectId] ?? null,
  );
  const select = useSelection((state) => state.select);
  const persistSessionId = useSelection((state) => state.setSessionId);
  const startChoices = useSelection(
    (state) => state.startChoices[projectId] ?? NO_CHOICES,
  );
  const persistStartChoice = useSelection((state) => state.setStartChoice);
  const setStartChoice = useCallback(
    (id: string, value: string | null) =>
      persistStartChoice(projectId, id, value),
    [persistStartChoice, projectId],
  );

  const enabled = available && saved && paneCount < 3;
  const store = useMemo(
    () => suppliedStore ?? getAgentSessionsStore(projectId),
    [projectId, suppliedStore],
  );
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeSession(savedSessionId, listener),
    [savedSessionId, store],
  );
  const snapshot = useSyncExternalStore(subscribe, store.getSnapshot);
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
        ? notReadyNotice(agent.label, connected, savedSessionId, sessionState)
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
          `${agent.label} currently accepts text messages. Remove attachments and added context, or remove ${agent.label} from the selection, then send again.`,
        );
        return false;
      }
      if (!request.text.trim() || request.text.length > MAX_AGENT_PROMPT_CHARS) {
        setSendError(
          `${agent.label} needs a text message of at most ${MAX_AGENT_PROMPT_CHARS} characters. Edit the message and send again.`,
        );
        return false;
      }
      if (!ready || !savedSessionId) {
        setSendError(
          `Couldn't send to ${agent.label}. Check its connection and session, then send again. Your message will stay here.`,
        );
        return false;
      }
      store.prompt(savedSessionId, request.text);
      setSendError(null);
      return true;
    },
    [agent.label, enabled, ready, savedSessionId, store],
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

  // Callers list controllers in effect and memo dependencies, so the object
  // changes only when something it reports does.
  return useMemo(
    () => ({
      agent,
      available,
      enabled,
      setEnabled,
      store,
      sessionId: savedSessionId,
      startChoices,
      setStartChoice,
      setSessionId,
      entry,
      ready,
      busy,
      notice,
      send,
      stop,
      clear,
    }),
    [
      agent,
      available,
      busy,
      clear,
      enabled,
      entry,
      notice,
      ready,
      savedSessionId,
      send,
      setEnabled,
      setSessionId,
      setStartChoice,
      startChoices,
      stop,
      store,
    ],
  );
}
