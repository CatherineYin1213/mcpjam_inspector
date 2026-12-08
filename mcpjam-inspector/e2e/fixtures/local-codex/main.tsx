import { PreferencesStoreProvider } from "../../../client/src/stores/preferences/preferences-provider";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@mcpjam/design-system/tooltip";
import { Button } from "@mcpjam/design-system/button";
import {
  TraceViewModeTabs,
  type TraceViewMode,
} from "../../../client/src/components/evals/trace-view-mode-tabs";
import { Textarea } from "@mcpjam/design-system/textarea";
import { ClientSelector } from "../../../client/src/components/chat-v2/chat-input/client-selector";
import { PlaygroundCompareLayout } from "../../../client/src/components/ui-playground/playground-compare-layout";
import { LocalAgentPane } from "../../../client/src/components/playground/local-agent-pane";
import { useLocalAgentComparison } from "../../../client/src/hooks/use-local-agent-comparison";
import { CODEX_AGENT } from "../../../client/src/lib/agent-sessions/local-agents";
import { rememberAccessToken } from "../../../client/src/lib/access-link";
import { persistLocalComputerConsent } from "../../../client/src/lib/local-computer-consent";
import { ComparePaneSelect } from "../../../client/src/components/playground/ComparePaneSelect";
import { LocalAgentToolsPane } from "../../../client/src/components/playground/local-agent-tools-pane";
import {
  useComparePaneStore,
  useSelectedComparePane,
} from "../../../client/src/stores/compare-pane-store";
import "./styles.css";

// Cloud panes are fixtures; the shared selector, local controller, socket and agent are real.
rememberAccessToken("fixture-session-token");
persistLocalComputerConsent({
  token: "fixture-consent-token",
  grantedAt: "fixture",
});
const hosts = ["Claude", "ChatGPT", "Cursor"].map((name) => ({
  hostId: name,
  name,
}));
function Fixture() {
  const [mode, setMode] = useState<Exclude<TraceViewMode, "tools">>("chat");
  const [selected, setSelected] = useState(["Claude"]);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState("");
  const [lane, setLane] = useState<string | null>(null);
  const local = useLocalAgentComparison(
    CODEX_AGENT,
    "codex-smoke",
    true,
    selected.length,
  );
  const pane = useSelectedComparePane();
  useEffect(() => {
    useComparePaneStore
      .getState()
      .publishPanes([
        ...selected.map((name) => ({
          paneId: name,
          label: name,
          hostId: name,
          environmentId: null,
          serverNames: [],
        })),
        ...(local.enabled
          ? [
              {
                paneId: CODEX_AGENT.laneId,
                label: CODEX_AGENT.label,
                hostId: null,
                environmentId: null,
                serverNames: [],
                localAgentSession: {
                  agentLabel: CODEX_AGENT.label,
                  testIdPrefix: CODEX_AGENT.testIdPrefix,
                  store: local.store,
                  sessionId: local.sessionId,
                  mcpServers: [],
                },
              },
            ]
          : []),
      ]);
    return () => useComparePaneStore.getState().publishPanes([]);
  }, [selected, local.enabled, local.store, local.sessionId]);
  return (
    <main className="flex h-dvh flex-col gap-4 bg-background p-4 text-foreground">
      <TraceViewModeTabs
        mode={mode}
        onModeChange={(next) => {
          if (next !== "tools") setMode(next);
        }}
        showToolsTab={false}
        layout="fullWidth"
      />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 shrink-0 flex-col border-r border-border">
          {pane && <ComparePaneSelect selected={pane} />}
          <div className="min-h-0 flex-1">
            {pane?.localAgentSession ? (
              <LocalAgentToolsPane localAgent={pane.localAgentSession} />
            ) : (
              <p className="p-3">Cloud tools fixture</p>
            )}
          </div>
        </aside>
        <PlaygroundCompareLayout
          lanes={[
            ...selected.map((name) => ({ id: name, label: name })),
            ...(local.enabled
              ? [{ id: CODEX_AGENT.laneId, label: CODEX_AGENT.label }]
              : []),
          ]}
          selectedLaneId={lane}
          onSelectLane={setLane}
          gridTestId="comparison-grid"
        >
          {(panel) => (
            <>
              {selected.map((name) =>
                panel(name, () => (
                  <section className="h-full rounded-lg border border-border p-4">
                    <h2>{name}</h2>
                    <p>Cloud client fixture</p>
                    <p>{sent}</p>
                  </section>
                )),
              )}
              {local.enabled &&
                panel(CODEX_AGENT.laneId, () => (
                  <LocalAgentPane
                    agent={CODEX_AGENT}
                    projectId="codex-smoke"
                    store={local.store}
                    sessionId={local.sessionId}
                    onSessionIdChange={local.setSessionId}
                    startChoices={local.startChoices}
                    onStartChoiceChange={local.setStartChoice}
                    viewMode={mode}
                    onViewModeChange={setMode}
                    sharedComposer
                  />
                ))}
            </>
          )}
        </PlaygroundCompareLayout>
      </div>
      <form
        className="space-y-2 rounded-lg border border-border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!local.send({ text: draft, prependMessages: [] })) return;
          setSent(draft);
          setDraft("");
        }}
      >
        {local.notice && <p>{local.notice}</p>}
        <Textarea
          aria-label="Shared message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex justify-between">
          <ClientSelector
            hosts={hosts}
            projectId={null}
            cloudProjectId={null}
            currentHostId={selected[0]}
            selectedHostIds={selected}
            onHostChange={(id) => setSelected([id])}
            onSelectedHostIdsChange={setSelected}
            onMultiHostEnabledChange={() => {}}
            onPromoteLead={(id) =>
              setSelected([id, ...selected.filter((value) => value !== id)])
            }
            enableMultiHost
            maxSelectedHosts={3 - Number(local.enabled)}
            localAgents={[
              {
                id: CODEX_AGENT.laneId,
                label: CODEX_AGENT.label,
                logoName: CODEX_AGENT.hostLogoName,
                selected: local.enabled,
                onSelectedChange: local.setEnabled,
              },
            ]}
          />
          <Button type="submit" disabled={local.busy || !draft.trim()}>
            Send
          </Button>
        </div>
      </form>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <TooltipProvider>
      <PreferencesStoreProvider>
        <Fixture />
      </PreferencesStoreProvider>
    </TooltipProvider>
  </React.StrictMode>,
);
