import { AgentSessionPermissions } from "./agent-session-permissions";
import {
  ComparePaneFrame,
  ComparePaneHeader,
} from "@/components/ui-playground/compare-pane-frame";
import { ComparePaneSummary } from "@/components/ui-playground/compare-pane-settings";
import { useState, useSyncExternalStore } from "react";
import { describeError } from "@mcpjam/sdk/browser";
import { Button } from "@mcpjam/design-system/button";
import { Textarea } from "@mcpjam/design-system/textarea";
import type { TraceViewMode } from "@/components/evals/trace-view-mode-tabs";
import { LocalComputerConsentGate } from "@/components/computer/LocalComputerConsentGate";
import { ErrorCard } from "@/components/ui/error-card";
import { useLocalComputerConsent } from "@/hooks/useLocalComputerConsent";
import { AgentSessionClient } from "@/lib/agent-session-client";
import { agentSessionErrorMessage } from "@/lib/agent-session-transport";
import { MAX_AGENT_PROMPT_CHARS } from "@/shared/agent-session-protocol";
import { CodexSettings } from "./codex-settings";
import { AgentSessionStatus } from "./agent-session-status";
import { CodexActions } from "./codex-actions";
import { Folder } from "lucide-react";
import { AgentSessionView } from "./agent-session-view";
import {
  ScenarioHostStyleProvider,
  ScenarioHostThemeProvider,
} from "@/contexts/scenario-client-style-context";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

interface CodexPaneProps {
  projectId: string;
  client?: AgentSessionClient;
  sharedComposer?: boolean;
  viewMode?: Exclude<TraceViewMode, "tools">;
}

export function CodexPane({
  projectId,
  client,
  sharedComposer,
  viewMode,
}: CodexPaneProps) {
  const consent = useLocalComputerConsent();
  if (!consent.granted)
    return (
      <ComparePaneFrame className="overflow-auto p-6">
        <LocalComputerConsentGate
          onAllow={consent.grant}
          agentName="Codex"
          location="playground_agent_sessions"
        />
      </ComparePaneFrame>
    );
  return (
    <ConnectedCodexPane
      key={projectId}
      projectId={projectId}
      onRenewConsent={consent.revoke}
      client={client}
      sharedComposer={sharedComposer}
      viewMode={viewMode}
    />
  );
}

export function ConnectedCodexPane({
  projectId,
  onRenewConsent,
  client: suppliedClient,
  sharedComposer = false,
  viewMode = "chat",
}: CodexPaneProps & {
  onRenewConsent: () => Promise<void>;
}) {
  const [client] = useState(
    () => suppliedClient ?? new AgentSessionClient(projectId),
  );
  const state = useSyncExternalStore(client.subscribeAndReconnect, client.getSnapshot);
  const theme = usePreferencesStore((preferences) => preferences.themeMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const connected = state.connection === "connected";
  const canSend =
    connected &&
    state.session?.state === "running" &&
    !state.view.busy &&
    !state.pending;
  const lastError = [...state.view.events]
    .reverse()
    .find((event) => event.type === "error");
  const error = state.error
    ? {
        ...describeError(
          lastError?.type === "error" ? lastError.message : state.error,
        ),
        title: "Codex session needs attention",
        oneLine: agentSessionErrorMessage(state.error),
        likelyCauses: [],
        nextSteps: [],
      }
    : null;

  return (
    <ComparePaneFrame role="region" aria-label="Codex session">
      <ComparePaneHeader
        label="Codex"
        logoSrc="/codex-logo.svg"
        className="text-card-foreground"
        actions={
          <>
            <AgentSessionStatus state={state} />
            <CodexActions
              state={state}
              client={client}
              onOpenSettings={() => setSettingsOpen(true)}
            />
            <CodexSettings
              client={client}
              state={state}
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
            />
          </>
        }
      />
      <ComparePaneSummary modelName="From local Codex configuration">
        <span
          className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground ph-no-capture"
          data-private
        >
          <Folder className="size-3.5 shrink-0" aria-hidden />
          <span
            className="truncate"
            title={
              state.session?.cwd ?? state.defaultWorkingDirectory ?? undefined
            }
          >
            {state.session?.cwd ?? "MCPJam workspace"}
          </span>
        </span>
      </ComparePaneSummary>
      {state.recoveryError && (
        <div role="alert" className="space-y-2 p-3 text-sm">
          <p>{state.recoveryError}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={client.retrySavingSession}
          >
            Retry saving session
          </Button>
        </div>
      )}
      {error && (
        <div className="space-y-3 p-3">
          <ErrorCard
            error={error}
            density="card"
            onRetry={() => void client.connect()}
          />
          {state.error === "403" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onRenewConsent()}
            >
              Renew local computer permission
            </Button>
          )}
        </div>
      )}
      <ScenarioHostStyleProvider value="chatgpt">
        <ScenarioHostThemeProvider value={theme}>
          <AgentSessionView
            agentName="Codex"
            mode={viewMode}
            state={state}
            sharedComposer={sharedComposer}
            emptyAction={
              <CodexActions
                state={state}
                client={client}
                onOpenSettings={() => setSettingsOpen(true)}
                empty
              />
            }
          />
        </ScenarioHostThemeProvider>
      </ScenarioHostStyleProvider>
      <AgentSessionPermissions
        agentName="Codex"
        client={client}
        state={state}
      />
      {!sharedComposer && (
        <form
          className="space-y-2 border-t border-border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            client.prompt();
          }}
        >
          <Textarea
            aria-label="Message Codex"
            className="ph-no-capture"
            data-private
            value={state.draft}
            onChange={(event) => client.setDraft(event.target.value)}
            disabled={state.pending === "prompt"}
            placeholder="Ask Codex to work in this folder…"
            maxLength={MAX_AGENT_PROMPT_CHARS}
          />
          <div className="flex justify-end gap-2">
            {state.view.busy && (
              <Button
                type="button"
                variant="outline"
                disabled={!connected || Boolean(state.pending)}
                onClick={() => client.control("cancel")}
              >
                {state.pending === "cancel" ? "Cancelling…" : "Cancel response"}
              </Button>
            )}
            <Button type="submit" disabled={!canSend || !state.draft.trim()}>
              Send
            </Button>
          </div>
        </form>
      )}
    </ComparePaneFrame>
  );
}
