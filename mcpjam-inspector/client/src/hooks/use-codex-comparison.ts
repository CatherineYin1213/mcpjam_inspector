import { useMemo, useState, useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { AgentSessionClient } from "@/lib/agent-session-client";
import { HOSTED_MODE } from "@/lib/config";
import { useAgentSessionsAvailable } from "@/hooks/useAgentSessionsAvailable";
import { useLocalComputerConsent } from "@/hooks/useLocalComputerConsent";
import { MAX_AGENT_PROMPT_CHARS } from "@/shared/agent-session-protocol";
import type { BroadcastChatTurnRequest } from "@/components/chat-v2/multi-model-chat-card";

interface LocalSelection {
  projects: Record<string, boolean>;
  select: (projectId: string, selected: boolean) => void;
}

const useLocalSelection = create<LocalSelection>()(
  persist(
    (set) => ({
      projects: {},
      select: (projectId, selected) =>
        set((state) => ({
          projects: { ...state.projects, [projectId]: selected },
        })),
    }),
    { name: "mcpjam-local-codex-selection" },
  ),
);

export const CODEX_LANE = { id: "local:codex", label: "Codex" };

/** Local execution has its own controller; it never becomes a hosted model request. */
export function useCodexComparison(
  projectId: string,
  allowed: boolean,
  paneCount: number,
) {
  const agentSessionsAvailable = useAgentSessionsAvailable();
  const available =
    allowed &&
    !HOSTED_MODE &&
    (agentSessionsAvailable ||
      import.meta.env.VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED === "true");
  const saved = useLocalSelection(
    (state) => state.projects[projectId] ?? false,
  );
  const select = useLocalSelection((state) => state.select);
  const enabled = available && saved && paneCount < 3;
  const client = useMemo(() => new AgentSessionClient(projectId), [projectId]);
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [sendError, setSendError] = useState<string | null>(null);
  const consent = useLocalComputerConsent();
  const ready =
    enabled &&
    consent.granted &&
    state.connection === "connected" &&
    state.session?.state === "running" &&
    !state.view.busy &&
    !state.pending;
  const busy =
    enabled &&
    consent.granted &&
    state.connection === "connected" &&
    (state.view.busy || state.pending === "prompt");
  const notice = enabled
    ? (sendError ??
      (!ready && !busy
        ? "Codex is not ready. Connect and start a session in its pane, or remove it from the client selection. Your message will stay here."
        : null))
    : null;

  const setEnabled = (next: boolean) => {
    if (next && (!available || paneCount >= 3)) return;
    if (!next) client.control("stop");
    select(projectId, next);
    setSendError(null);
  };
  const send = (request: Omit<BroadcastChatTurnRequest, "id">): boolean => {
    if (!enabled) return true;
    if (
      request.files?.length ||
      request.prependMessages.length ||
      request.widgetModelContext?.length
    ) {
      setSendError(
        "Codex currently accepts text messages. Remove attachments and added context, or remove Codex from the selection, then send again.",
      );
      return false;
    }
    if (!request.text.trim() || request.text.length > MAX_AGENT_PROMPT_CHARS) {
      setSendError(
        `Codex needs a text message of at most ${MAX_AGENT_PROMPT_CHARS} characters. Edit the message and send again.`,
      );
      return false;
    }
    if (!client.prompt(request.text)) {
      setSendError(
        "Couldn't send to Codex. Check its connection and session, then send again. Your message will stay here.",
      );
      return false;
    }
    setSendError(null);
    return true;
  };
  return { available, enabled, setEnabled, client, ready, busy, notice, send };
}
