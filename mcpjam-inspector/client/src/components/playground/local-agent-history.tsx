/**
 * Saved local agent sessions in the Playground's Sessions rail. The local
 * server records every session (`~/.mcpjam/agent-sessions/sessions.sqlite`),
 * and a pane restores a stopped one when it follows its id, so a row only has
 * to put the session in its agent's pane.
 */
import { useSyncExternalStore } from "react";
import { Button } from "@mcpjam/design-system/button";
import { formatRelativeTime } from "@/components/chat-v2/history/ChatHistoryRow";
import type { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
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

export function LocalAgentSessionsSection({ history }: { history: LocalAgentHistory }) {
  const { store, projectId, open } = history;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const themeMode = usePreferencesStore((preferences) => preferences.themeMode);
  const sessions = Object.values(snapshot.sessions)
    .flatMap((entry) => (entry.summary ? [{ summary: entry.summary, title: entry.view.title }] : []))
    .sort((a, b) => b.summary.updatedAt - a.summary.updatedAt);
  const connected = snapshot.status.kind === "open";

  if (sessions.length === 0 && connected) return null;
  return (
    <section className="border-b border-border px-2 py-2" aria-label="Local client sessions">
      <div className="px-1 pb-1 text-[11px] font-medium text-muted-foreground">
        Local clients
      </div>
      {sessions.length === 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-full justify-start px-1 text-xs"
          disabled={snapshot.status.kind === "connecting"}
          onClick={() => store.connect(() => mintAuthorizedAgentNonce(projectId))}
        >
          {snapshot.status.kind === "connecting" ? "Loading saved sessions…" : "Show saved sessions"}
        </Button>
      ) : (
        <ul className="max-h-56 space-y-0.5 overflow-y-auto">
          {sessions.map(({ summary, title }) => {
            const agent = LOCAL_AGENTS.find((entry) => entry.cli === summary.cli);
            const label = agent?.label ?? summary.cli;
            return (
              <li key={summary.id}>
                <button
                  type="button"
                  onClick={() => open(summary.cli, summary.id)}
                  className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {agent ? (
                    <img
                      src={localAgentLogo(agent, themeMode === "dark" ? "dark" : "light")}
                      alt=""
                      className="size-4 shrink-0 rounded-sm"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {title || `${label} session`}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {summary.state === "running" ? "Running · " : ""}
                    {formatRelativeTime(summary.updatedAt)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
