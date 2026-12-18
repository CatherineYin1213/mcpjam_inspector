/**
 * Saved local agent sessions in the Playground's Sessions rail. The local
 * server records every session (`~/.mcpjam/agent-sessions/sessions.sqlite`),
 * and a pane restores a stopped one when it follows its id, so a row only has
 * to put the session in its agent's pane.
 */
import { useCallback, useSyncExternalStore } from "react";
import { formatRelativeTime } from "@/components/chat-v2/history/ChatHistoryRow";
import type { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import type { AgentSessionSummary } from "@/shared/agent-session-protocol";
import { loadStoredLocalComputerConsent } from "@/lib/local-computer-consent";
import { cn } from "@/lib/utils";
import { mintAuthorizedAgentNonce } from "@/lib/agent-sessions/local-agent-consent";
import { LOCAL_AGENTS, localAgentLogo } from "@/lib/agent-sessions/local-agents";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

export type OpenLocalAgentSession = (cli: string, sessionId: string) => void;

export interface LocalAgentHistory {
  projectId: string;
  store: AgentSessionsStore;
  open: OpenLocalAgentSession;
}

/** Selects the session's agent for a Compare pane, then points the pane at it. */
export function openSavedLocalAgentSession<
  T extends Pick<LocalAgentComparisonController, "agent" | "enabled" | "setSessionId">,
>(
  agents: readonly T[],
  setSelected: (local: T, selected: boolean) => void,
  cli: string,
  sessionId: string,
): void {
  const local = agents.find((entry) => entry.agent.cli === cli);
  if (!local) return;
  if (!local.enabled) setSelected(local, true);
  local.setSessionId(sessionId);
}

const NO_HISTORY = {
  subscribe: () => () => {},
  getSnapshot: () => null,
};

interface LocalAgentSessionRow {
  summary: AgentSessionSummary;
  title: string | null;
}

export interface LocalAgentSessions {
  history: LocalAgentHistory;
  rows: LocalAgentSessionRow[];
  /** The socket is not open, so saved sessions are not loaded yet. */
  needsLoad: boolean;
  loading: boolean;
}

/**
 * Saved sessions of the project's local clients, newest first. Subscribing
 * loads them when this machine already granted local access; otherwise
 * `needsLoad` asks for a click, which may show the consent prompt.
 */
export function useLocalAgentSessions(
  history: LocalAgentHistory | undefined,
): LocalAgentSessions | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!history) return NO_HISTORY.subscribe();
      const unsubscribe = history.store.subscribe(onChange);
      if (
        history.store.getSnapshot().status.kind === "idle" &&
        loadStoredLocalComputerConsent()
      ) {
        history.store.connect(() => mintAuthorizedAgentNonce(history.projectId));
      }
      return unsubscribe;
    },
    [history],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    history ? history.store.getSnapshot : NO_HISTORY.getSnapshot,
  );
  if (!history || !snapshot) return null;
  const rows = Object.values(snapshot.sessions)
    .flatMap((entry) => (entry.summary ? [{ summary: entry.summary, title: entry.view.title }] : []))
    .sort((a, b) => b.summary.updatedAt - a.summary.updatedAt);
  const status = snapshot.status.kind;
  return { history, rows, needsLoad: status !== "open", loading: status === "connecting" };
}

/** Local client sessions as plain rows of the Sessions list. */
export function LocalAgentSessionRows({ sessions }: { sessions: LocalAgentSessions }) {
  const { history, rows, needsLoad, loading } = sessions;
  const themeMode = usePreferencesStore((preferences) => preferences.themeMode);

  if (rows.length === 0) {
    if (!needsLoad) return null;
    return (
      <button
        type="button"
        disabled={loading}
        onClick={() => history.store.connect(() => mintAuthorizedAgentNonce(history.projectId))}
        className={cn(ROW_CLASS, "text-muted-foreground disabled:cursor-default")}
      >
        {loading ? "Loading local sessions…" : "Show local sessions"}
      </button>
    );
  }
  return (
    <ul className="min-w-0 space-y-0.5" aria-label="Local client sessions">
      {rows.map(({ summary, title }) => {
        const agent = LOCAL_AGENTS.find((entry) => entry.cli === summary.cli);
        const label = title || `${agent?.label ?? summary.cli} session`;
        return (
          <li key={summary.id}>
            <button
              type="button"
              onClick={() => history.open(summary.cli, summary.id)}
              className={ROW_CLASS}
            >
              <span className="inline-flex size-4 shrink-0 items-center justify-center">
                {agent ? (
                  <img
                    src={localAgentLogo(agent, themeMode === "dark" ? "dark" : "light")}
                    alt=""
                    className="size-3.5 rounded-sm"
                  />
                ) : null}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium" title={label}>
                {label}
              </span>
              {summary.state === "running" ? (
                <span className="shrink-0 text-[10px] text-muted-foreground">Running</span>
              ) : null}
              <span className="w-7 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
                {formatRelativeTime(summary.updatedAt)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const ROW_CLASS =
  "flex w-full min-w-0 items-center gap-1.5 rounded-md py-1.5 pl-0 pr-2 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
