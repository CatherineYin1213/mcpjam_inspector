import { useSyncExternalStore } from "react";
import { Badge } from "@mcpjam/design-system/badge";
import type { LocalAgentPaneRef } from "@/stores/compare-pane-store";
import { LocalAgentTranscript } from "./local-agent-transcript";
import { formatCompactTokens } from "./local-agent-usage";

function statusLabel(
  connectionKind: string,
  sessionState: string | null,
  turnActive: boolean,
): string {
  if (connectionKind !== "open") {
    return connectionKind === "connecting" ? "Connecting" : "Disconnected";
  }
  if (!sessionState) return "Connected";
  if (turnActive) return "Running turn";
  if (sessionState === "running") return "Ready";
  if (sessionState === "starting") return "Starting";
  if (sessionState === "stopped") return "Stopped";
  if (sessionState === "crashed") return "Crashed";
  return sessionState;
}

/**
 * Left-rail Tools view when a local ACP agent pane (GitHub Copilot) is active
 * in Compare mode. Shows live connection status, workspace folder, active ACP
 * config, attached MCP servers, and observed tool calls.
 */
export function LocalAgentToolsPane({
  localAgent,
}: {
  localAgent: LocalAgentPaneRef;
}) {
  const snapshot = useSyncExternalStore(
    localAgent.store.subscribe,
    localAgent.store.getSnapshot,
  );
  const entry = localAgent.sessionId
    ? (snapshot.sessions[localAgent.sessionId] ?? null)
    : null;
  const sessionState = entry?.view.state ?? entry?.summary?.state ?? null;
  const cwd = entry?.summary?.cwd ?? snapshot.defaultWorkingDirectory;
  const configOptions = entry?.view.config ?? [];
  const attached = entry?.view.attachedMcpServers;
  const servers = attached ?? localAgent.mcpServers;
  const selectionChanged =
    attached !== undefined &&
    (attached.length !== localAgent.mcpServers.length ||
      attached.some(
        ({ name, type }) =>
          !localAgent.mcpServers.some((s) => s.name === name && s.type === type),
      ));
  const toolItems = (entry?.view.items ?? []).filter(
    (item) => item.kind === "tool",
  );

  return (
    <section
      aria-label={`${localAgent.agentLabel} tools`}
      className="h-full overflow-auto"
    >
      <div className="space-y-2.5 border-b border-border p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate font-medium">
            {localAgent.agentLabel} · This machine
          </h3>
          <Badge variant="outline" className="shrink-0 text-[10px]">
            {statusLabel(
              snapshot.status.kind,
              sessionState,
              Boolean(entry?.view.turnActive),
            )}
          </Badge>
        </div>

        {cwd ? (
          <p
            className="break-all font-mono text-[11px] text-muted-foreground ph-no-capture"
            data-private
          >
            {cwd}
          </p>
        ) : null}

        {configOptions.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {configOptions.map((option) => {
              const label =
                option.type === "boolean"
                  ? option.currentValue
                    ? "On"
                    : "Off"
                  : (option.options.find(
                      (choice) => choice.value === option.currentValue,
                    )?.name ?? option.currentValue);
              return (
                <Badge
                  key={option.id}
                  variant="secondary"
                  className="text-[10px]"
                >
                  {option.name}: {label}
                </Badge>
              );
            })}
          </div>
        ) : null}

        {entry?.view.usage || entry?.view.lastTurnUsage?.totalTokens !== undefined ? (
          <div className="text-[11px] text-muted-foreground">
            {entry?.view.usage
              ? `Context: ${formatCompactTokens(entry.view.usage.used)} / ${formatCompactTokens(entry.view.usage.size)} (${entry.view.usage.size > 0 ? Math.round((entry.view.usage.used / entry.view.usage.size) * 100) : 0}%)`
              : null}
            {entry?.view.lastTurnUsage?.totalTokens !== undefined
              ? `${entry?.view.usage ? " · " : ""}Last turn: ${entry.view.lastTurnUsage.totalTokens.toLocaleString()} tokens`
              : null}
          </div>
        ) : null}

        <div className="space-y-1">
          <p className="text-[11px] font-medium text-muted-foreground">
            Attached MCP servers ({servers.length})
          </p>
          {servers.length > 0 && (
            <ul className="space-y-1 text-xs text-foreground">
              {servers.map((server) => (
                <li
                  key={server.name}
                  className="rounded border border-border/60 bg-muted/20 px-2 py-1"
                >
                  <span className="font-medium">{server.name}</span>{" "}
                  <span className="text-[10px] text-muted-foreground">
                    ({server.type})
                  </span>
                </li>
              ))}
            </ul>
          )}
          {servers.length === 0 && !selectionChanged && (
            <p className="text-xs text-muted-foreground">
              Connected Playground MCP servers are forwarded when starting a
              session.
            </p>
          )}
          {selectionChanged && (
            <p className="text-xs text-muted-foreground">
              Start a new session to use the current server selection.
            </p>
          )}
        </div>
      </div>

      <h4 className="px-3 pt-3 text-xs font-medium text-muted-foreground">
        Tool activity ({toolItems.length})
      </h4>
      {toolItems.length > 0 ? (
        <div className="p-3">
          <LocalAgentTranscript
            agent={{ label: localAgent.agentLabel, testIdPrefix: localAgent.testIdPrefix }}
            items={toolItems}
            onDecide={(requestId, outcome) => {
              if (localAgent.sessionId) {
                localAgent.store.decide(localAgent.sessionId, requestId, outcome);
              }
            }}
          />
        </div>
      ) : (
        <p className="p-3 text-xs text-muted-foreground">
          Tool calls will appear here when {localAgent.agentLabel} invokes a
          built-in or MCP tool.
        </p>
      )}
    </section>
  );
}
