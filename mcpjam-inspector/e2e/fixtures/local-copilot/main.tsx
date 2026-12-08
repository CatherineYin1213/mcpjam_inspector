import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Moon, Sun } from "lucide-react";
import { TooltipProvider } from "@mcpjam/design-system/tooltip";
import { Button } from "@mcpjam/design-system/button";
import { Textarea } from "@mcpjam/design-system/textarea";
import {
  PreferencesStoreProvider,
  usePreferencesStore,
} from "../../../client/src/stores/preferences/preferences-provider";
import {
  TraceViewModeTabs,
  type TraceViewMode,
} from "../../../client/src/components/evals/trace-view-mode-tabs";
import { ClientSelector } from "../../../client/src/components/chat-v2/chat-input/client-selector";
import { PlaygroundCompareLayout } from "../../../client/src/components/ui-playground/playground-compare-layout";
import {
  ComparePaneFrame,
  ComparePaneHeader,
} from "../../../client/src/components/ui-playground/compare-pane-frame";
import { ComparePaneSummary } from "../../../client/src/components/ui-playground/compare-pane-settings";
import { resolveHostLogoByName } from "../../../client/src/lib/host-logo";
import { LocalAgentPane } from "../../../client/src/components/playground/local-agent-pane";
import { LocalAgentToolsPane } from "../../../client/src/components/playground/local-agent-tools-pane";
import { ComparePaneSelect } from "../../../client/src/components/playground/ComparePaneSelect";
import { useLocalAgentComparison } from "../../../client/src/hooks/use-local-agent-comparison";
import { COPILOT_AGENT } from "../../../client/src/lib/agent-sessions/local-agents";

const COPILOT_LANE = { id: COPILOT_AGENT.laneId, label: COPILOT_AGENT.label };
import { rememberAccessToken } from "../../../client/src/lib/access-link";
import { persistLocalComputerConsent } from "../../../client/src/lib/local-computer-consent";
import {
  useComparePaneStore,
  useSelectedComparePane,
  type ComparePaneOption,
} from "../../../client/src/stores/compare-pane-store";
import type { AgentMcpServer } from "../../../shared/agent-session-protocol";
import "./styles.css";

// Cloud panes use styled local cards; ClientSelector, ComparePaneSelect,
// LocalAgentToolsPane, LocalAgentPane, WebSocket transport, SQLite, and copilot --acp
// are all real.
rememberAccessToken("fixture-session-token");
persistLocalComputerConsent({
  token: "fixture-consent-token",
  grantedAt: "fixture",
});

const FIXTURE_HOST_META: Record<
  string,
  { name: string; defaultModel: string }
> = {
  Claude: { name: "Claude", defaultModel: "Claude Sonnet 4.5" },
  ChatGPT: { name: "ChatGPT", defaultModel: "GPT-5" },
  Cursor: { name: "Cursor", defaultModel: "Claude Sonnet 4.5" },
};

const FIXTURE_HOSTS = Object.keys(FIXTURE_HOST_META).map((name) => ({
  hostId: name,
  name,
}));

function fixtureMcpServer(url: string): AgentMcpServer {
  return {
    type: "http",
    name: "mcp-check-fixture",
    url,
    headers: [],
  };
}

function FixtureApp() {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("project") || "copilot-smoke";
  const themeMode = usePreferencesStore((s) => s.themeMode);
  const setThemeMode = usePreferencesStore((s) => s.setThemeMode);
  const effectiveTheme: "light" | "dark" =
    themeMode === "light" ? "light" : "dark";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", effectiveTheme === "dark");
  }, [effectiveTheme]);

  const [viewMode, setViewMode] =
    useState<Exclude<TraceViewMode, "tools">>("chat");
  const [selectedHostIds, setSelectedHostIds] = useState<string[]>(["Claude"]);
  const [attachFixtureMcp, setAttachFixtureMcp] = useState(
    params.get("mcp") !== "0",
  );
  const [draft, setDraft] = useState("");
  const [broadcastLog, setBroadcastLog] = useState<string[]>([]);
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(
    COPILOT_LANE.id,
  );

  const localCopilot = useLocalAgentComparison(
    COPILOT_AGENT,
    projectId,
    true,
    selectedHostIds.length,
  );

  const mcpUrl = params.get("mcpUrl") || "http://localhost:3001/mcp";
  const mcpServers = useMemo<AgentMcpServer[]>(
    () => (attachFixtureMcp ? [fixtureMcpServer(mcpUrl)] : []),
    [attachFixtureMcp, mcpUrl],
  );
  const serverSummary =
    mcpServers.length === 0
      ? "No servers"
      : mcpServers.length === 1
        ? "1 server"
        : `${mcpServers.length} servers`;

  const selectedComparePane = useSelectedComparePane();

  useEffect(() => {
    const panes: ComparePaneOption[] = [
      ...selectedHostIds.map((hostId) => ({
        paneId: hostId,
        label: hostId,
        logoSrc: resolveHostLogoByName(hostId, effectiveTheme),
        modelName: FIXTURE_HOST_META[hostId]?.defaultModel ?? "Cloud model",
        serverSummary,
        hostId,
        environmentId: null,
        serverNames: null,
      })),
      ...(localCopilot.enabled
        ? [
            {
              paneId: COPILOT_LANE.id,
              label: COPILOT_LANE.label,
              logoSrc:
                effectiveTheme === "dark"
                  ? "/github_copilot_logo_dark.png"
                  : "/github_copilot_logo_light.png",
              modelName: "Copilot CLI (ACP)",
              serverSummary,
              hostId: null,
              environmentId: null,
              serverNames: mcpServers.map((s) => s.name),
              localAgentSession: {
                agentLabel: COPILOT_LANE.label,
                testIdPrefix: COPILOT_AGENT.testIdPrefix,
                store: localCopilot.store,
                sessionId: localCopilot.sessionId,
                mcpServers,
              },
            },
          ]
        : []),
    ];
    useComparePaneStore.getState().publishPanes(panes);
  }, [
    effectiveTheme,
    localCopilot.enabled,
    localCopilot.sessionId,
    localCopilot.store,
    mcpServers,
    selectedHostIds,
    serverSummary,
  ]);

  const lanes = useMemo(
    () => [
      ...selectedHostIds.map((hostId) => ({
        id: `host:${hostId}`,
        label: hostId,
        logoSrc: resolveHostLogoByName(hostId, effectiveTheme),
      })),
      ...(localCopilot.enabled
        ? [
            {
              id: COPILOT_LANE.id,
              label: COPILOT_LANE.label,
              logoSrc:
                effectiveTheme === "dark"
                  ? "/github_copilot_logo_dark.png"
                  : "/github_copilot_logo_light.png",
            },
          ]
        : []),
    ],
    [effectiveTheme, localCopilot.enabled, selectedHostIds],
  );

  const handleBroadcastSend = () => {
    const text = draft.trim();
    if (!text) return;
    const sent = localCopilot.send({
      text,
      prependMessages: [],
    });
    if (!sent) return;
    setBroadcastLog((prev) => [...prev, text]);
    setDraft("");
  };

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold">
            Playground · Local Copilot (ACP)
          </span>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={attachFixtureMcp}
              onChange={(event) => setAttachFixtureMcp(event.target.checked)}
              data-testid="toggle-fixture-mcp"
            />
            Attach mcp-check-fixture (:3001/mcp)
          </label>
        </div>
        <div className="flex items-center gap-2">
          <TraceViewModeTabs
            mode={viewMode}
            onModeChange={(next) => {
              if (next !== "tools") setViewMode(next);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={
              effectiveTheme === "dark"
                ? "Switch to light theme"
                : "Switch to dark theme"
            }
            onClick={() =>
              setThemeMode(effectiveTheme === "dark" ? "light" : "dark")
            }
          >
            {effectiveTheme === "dark" ? (
              <Sun className="size-4" />
            ) : (
              <Moon className="size-4" />
            )}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-72 shrink-0 flex-col border-r border-border">
          {selectedComparePane ? (
            <ComparePaneSelect selected={selectedComparePane} />
          ) : null}
          <div className="min-h-0 flex-1 overflow-auto">
            {selectedComparePane?.localAgentSession ? (
              <LocalAgentToolsPane
                localAgent={selectedComparePane.localAgentSession}
              />
            ) : (
              <div className="space-y-2 p-3 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">
                  {selectedComparePane?.label ?? "Cloud client"} · Fixture pane
                </p>
                <p>
                  Select Copilot in the Pane dropdown above to inspect
                  live ACP session state, config options, attached MCP servers,
                  and observed tool calls.
                </p>
              </div>
            )}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <PlaygroundCompareLayout
            lanes={lanes}
            selectedLaneId={selectedLaneId}
            onSelectLane={setSelectedLaneId}
            gridTestId="local-copilot-compare-grid"
          >
            {(renderPanel) => [
              ...selectedHostIds.map((hostId) => {
                const logoSrc = resolveHostLogoByName(hostId, effectiveTheme);
                const modelName =
                  FIXTURE_HOST_META[hostId]?.defaultModel ?? "Cloud model";
                return renderPanel(`host:${hostId}`, () => (
                  <ComparePaneFrame key={hostId}>
                    <ComparePaneHeader label={hostId} logoSrc={logoSrc} />
                    <ComparePaneSummary
                      modelName={modelName}
                      details={[serverSummary, "Preview card"]}
                    />
                    <div className="flex flex-1 flex-col overflow-auto p-4">
                      {broadcastLog.length === 0 ? (
                        <div className="flex flex-1 items-center justify-center rounded-lg border border-border/60 p-6 text-center text-xs text-muted-foreground">
                          Send a shared message to compare alongside Copilot.
                        </div>
                      ) : (
                        <div className="space-y-2.5 text-sm">
                          {broadcastLog.map((msg, idx) => (
                            <div
                              key={`${hostId}-${idx}`}
                              className="space-y-1.5"
                            >
                              <div className="ml-auto max-w-[85%] rounded-lg bg-primary/10 px-3 py-2 text-foreground">
                                {msg}
                              </div>
                              <p className="text-xs text-muted-foreground">
                                Broadcast received by {hostId}. For live cloud{" "}
                                {hostId} replies alongside Copilot, run
                                the full signed-in Inspector on :5173.
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </ComparePaneFrame>
                ));
              }),
              ...(localCopilot.enabled
                ? [
                    renderPanel(COPILOT_LANE.id, () => (
                      <LocalAgentPane
                        agent={COPILOT_AGENT}
                        key={projectId}
                        projectId={projectId}
                        store={localCopilot.store}
                        sessionId={localCopilot.sessionId}
                        onSessionIdChange={localCopilot.setSessionId}
                        mcpServers={mcpServers}
                        viewMode={viewMode}
                        onViewModeChange={setViewMode}
                        sharedComposer
                      />
                    )),
                  ]
                : []),
            ]}
          </PlaygroundCompareLayout>

          <footer className="border-t border-border p-3">
            {localCopilot.notice ? (
              <p
                className="mb-2 text-xs text-muted-foreground"
                data-testid="shared-composer-notice"
              >
                {localCopilot.notice}
              </p>
            ) : null}
            <div className="flex items-end gap-2">
              <div className="flex flex-1 flex-col gap-2">
                <Textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      handleBroadcastSend();
                    }
                  }}
                  placeholder="Send a shared prompt to selected clients..."
                  className="min-h-[60px] resize-none text-sm"
                  data-testid="shared-composer-input"
                />
                <div className="flex items-center justify-between gap-2">
                  <ClientSelector
                    hosts={FIXTURE_HOSTS}
                    projectId={null}
                    cloudProjectId={null}
                    currentHostId={selectedHostIds[0] ?? null}
                    selectedHostIds={selectedHostIds}
                    onHostChange={(hostId) => setSelectedHostIds([hostId])}
                    onSelectedHostIdsChange={setSelectedHostIds}
                    onMultiHostEnabledChange={() => {}}
                    onPromoteLead={(hostId) =>
                      setSelectedHostIds((prev) => [
                        hostId,
                        ...prev.filter((id) => id !== hostId),
                      ])
                    }
                    enableMultiHost
                    maxSelectedHosts={3 - Number(localCopilot.enabled)}
                    themeMode={effectiveTheme}
                    modalThemeMode={effectiveTheme}
                    localAgents={
                      localCopilot.available
                        ? [
                            {
                              id: COPILOT_AGENT.laneId,
                              label: COPILOT_AGENT.label,
                              logoName: COPILOT_AGENT.hostLogoName,
                              selected: localCopilot.enabled,
                              onSelectedChange: (next) => {
                                if (next && selectedHostIds.length >= 3) {
                                  setSelectedHostIds(selectedHostIds.slice(0, 2));
                                }
                                localCopilot.setEnabled(next);
                                if (next) setSelectedLaneId(COPILOT_LANE.id);
                              },
                            },
                          ]
                        : undefined
                    }
                  />
                  <div className="flex items-center gap-2">
                    {localCopilot.busy ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={localCopilot.stop}
                      >
                        Stop turn
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleBroadcastSend}
                      disabled={
                        !draft.trim() ||
                        (localCopilot.enabled && !localCopilot.ready)
                      }
                      data-testid="shared-composer-send"
                    >
                      Send
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <React.StrictMode>
      <PreferencesStoreProvider themeMode="dark">
        <TooltipProvider>
          <FixtureApp />
        </TooltipProvider>
      </PreferencesStoreProvider>
    </React.StrictMode>,
  );
}
