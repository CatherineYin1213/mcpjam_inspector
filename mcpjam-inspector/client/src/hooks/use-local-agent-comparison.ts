import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import {
  ensureLocalAgentConsent,
  withLocalAgentConsent,
} from "@/lib/agent-sessions/local-agent-consent";
import {
  prepareLocalAgent,
  localAgentStartError,
} from "@/lib/agent-sessions/prepare-local-agent";
import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import { MAX_AGENT_PROMPT_CHARS } from "@/shared/agent-session-protocol";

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

/** A sent message the agent's session has not echoed back yet. */
export interface PendingLocalAgentPrompt {
  text: string;
  at: number;
}

type PendingPrompt = PendingLocalAgentPrompt & {
  /** The session's last event when the prompt went out; null until then. */
  sentAfterSeq: number | null;
};

export interface LocalAgentComparisonController {
  agent: LocalAgentDescriptor;
  available: boolean;
  enabled: boolean;
  /** Selected, but the pane cap keeps it out of the grid. */
  capped: boolean;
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
  /** Shown in the pane while the session starts and until it echoes it. */
  pendingPrompt: PendingLocalAgentPrompt | null;
  prepare: (
    mcpServers: readonly AgentMcpServer[],
    isCurrent: () => boolean,
    pendingText?: string,
  ) => Promise<boolean>;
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
  /** Selected until the user picks for this project: an installed agent. */
  defaultSelected = false,
): LocalAgentComparisonController {
  const agentSessionsAvailable = useAgentSessionsAvailable();
  const available = allowed && agentSessionsAvailable;
  const useSelection = selectionStoreFor(agent);
  const saved = useSelection(
    (state) => state.projects[projectId] ?? defaultSelected,
  );
  // Sends read the selection when they run, and an agent selected by default
  // has no stored choice yet.
  const defaultSelectedRef = useRef(defaultSelected);
  defaultSelectedRef.current = defaultSelected;
  const isSelected = useCallback(
    () =>
      useSelection.getState().projects[projectId] ?? defaultSelectedRef.current,
    [projectId, useSelection],
  );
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
  const capped = available && saved && !enabled;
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
  const [preparingProject, setPreparingProject] = useState<string | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<PendingPrompt | null>(
    null,
  );
  const pendingPreparation = useRef<{
    projectId: string;
    promise: Promise<boolean>;
    cancel: () => void;
  } | null>(null);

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
  const busy = enabled &&
    (preparingProject === projectId || Boolean(entry?.view.turnActive));

  const notice = enabled ? sendError : null;

  // The echoed user message (or an error) replaces the pending one.
  const lastSeq = entry?.view.lastSeq ?? null;
  const sentAfterSeq = pendingPrompt?.sentAfterSeq ?? null;
  const echoed =
    sentAfterSeq !== null && lastSeq !== null && lastSeq > sentAfterSeq;
  const shownPendingText = enabled && !echoed ? pendingPrompt?.text : null;
  const shownPendingAt = pendingPrompt?.at ?? 0;
  const shownPending = useMemo(
    () =>
      shownPendingText ? { text: shownPendingText, at: shownPendingAt } : null,
    [shownPendingAt, shownPendingText],
  );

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
      if (next) {
        void ensureLocalAgentConsent().catch((error: unknown) => {
          setSendError(localAgentStartError(agent, error));
        });
      }
    },
    [agent, available, projectId, savedSessionId, select, sessionState, store],
  );

  const prepare = useCallback(
    (
      mcpServers: readonly AgentMcpServer[],
      isCurrent: () => boolean,
      pendingText?: string,
    ): Promise<boolean> => {
      if (pendingText) {
        setPendingPrompt({
          text: pendingText,
          at: Date.now(),
          sentAfterSeq: null,
        });
      }
      if (pendingPreparation.current?.projectId === projectId) {
        return pendingPreparation.current.promise;
      }
      setPreparingProject(projectId);
      setSendError(null);
      let cancelled = false;
      const stillSelected = () => !cancelled && isCurrent() && isSelected();
      const pending = withLocalAgentConsent(
        (consentToken) => prepareLocalAgent({
          agent,
          projectId,
          consentToken,
          store,
          sessionId: useSelection.getState().sessions[projectId] ?? null,
          choices: useSelection.getState().startChoices[projectId] ?? NO_CHOICES,
          mcpServers,
          isCurrent: stillSelected,
          onSession: (id) => {
            // A late create response must not replace the retry's session.
            if (stillSelected()) setSessionId(id);
            else store.stop(id);
          },
        }),
        stillSelected,
      )
        .then(() => stillSelected())
        .catch((error: unknown) => {
          if (stillSelected()) setSendError(localAgentStartError(agent, error));
          return false;
        })
        .then((ready) => {
          if (!ready) setPendingPrompt(null);
          return ready;
        })
        .finally(() => {
          if (pendingPreparation.current?.promise === pending) {
            pendingPreparation.current = null;
            setPreparingProject(null);
          }
        });
      pendingPreparation.current = {
        projectId,
        promise: pending,
        cancel: () => {
          cancelled = true;
        },
      };
      return pending;
    },
    [agent, isSelected, projectId, setSessionId, store, useSelection],
  );

  const deliver = useCallback(
    (request: Omit<BroadcastChatTurnRequest, "id">): boolean => {
      if (!enabled || !isSelected()) return false;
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
      const id = useSelection.getState().sessions[projectId];
      const current = store.getSnapshot();
      const session = id ? current.sessions[id] : null;
      if (
        !id || current.status.kind !== "open" ||
        session?.view.state !== "running" || session.view.turnActive
      ) return false;
      const sentAfterSeq = session.view.lastSeq;
      setPendingPrompt((pending) =>
        pending ? { ...pending, sentAfterSeq } : null,
      );
      store.prompt(id, request.text);
      setSendError(null);
      return true;
    },
    [agent.label, enabled, isSelected, projectId, store, useSelection],
  );
  const send = useCallback(
    (request: Omit<BroadcastChatTurnRequest, "id">): boolean => {
      const sent = deliver(request);
      if (!sent) setPendingPrompt(null);
      return sent;
    },
    [deliver],
  );

  const cancelPreparation = useCallback(() => {
    if (pendingPreparation.current?.projectId === projectId) {
      pendingPreparation.current.cancel();
      pendingPreparation.current = null;
      setPreparingProject(null);
    }
  }, [projectId]);

  const stop = useCallback(() => {
    cancelPreparation();
    if (!savedSessionId || !entry?.view.turnActive) return;
    store.cancel(savedSessionId);
  }, [cancelPreparation, entry?.view.turnActive, savedSessionId, store]);

  const clear = useCallback(() => {
    cancelPreparation();
    if (savedSessionId && sessionState && sessionState !== "stopped" && sessionState !== "crashed") {
      store.stop(savedSessionId);
    }
    persistSessionId(projectId, null);
    setSendError(null);
    setPendingPrompt(null);
  }, [cancelPreparation, persistSessionId, projectId, savedSessionId, sessionState, store]);

  // Callers list controllers in effect and memo dependencies, so the object
  // changes only when something it reports does.
  return useMemo(
    () => ({
      agent,
      available,
      enabled,
      capped,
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
      pendingPrompt: shownPending,
      prepare,
      send,
      stop,
      clear,
    }),
    [
      agent,
      available,
      busy,
      capped,
      clear,
      enabled,
      entry,
      notice,
      shownPending,
      prepare,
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
