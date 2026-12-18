import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CircleCheck, Loader2, Play, RotateCcw } from "lucide-react";
import { StickToBottom } from "use-stick-to-bottom";
import { ScrollToBottomButton } from "@/components/chat-v2/shared/scroll-to-bottom-button";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { Textarea } from "@mcpjam/design-system/textarea";
import type { ToolServerMap } from "@/lib/apis/mcp-tools-api";
import {
  ChatTraceViewModeHeaderBar,
  type TraceViewMode,
} from "@/components/evals/trace-view-mode-tabs";
import { TraceViewer } from "@/components/evals/trace-viewer";
import { searchTrace } from "@/components/evals/trace-search";
import { TraceSearchField } from "@/components/evals/trace-search-field";
import type { TraceRevealSelection } from "@/components/evals/trace-timeline";
import { TraceReplayButton } from "@/components/evals/trace-replay/trace-replay-dialog";
import { LiveTraceTimelineEmptyState } from "@/components/evals/live-trace-timeline-empty";
import { LocalComputerConsentGate } from "@/components/computer/LocalComputerConsentGate";
import { ScrollableJsonView } from "@/components/ui/json-editor";
import {
  ComparePaneFrame,
  ComparePaneHeader,
} from "@/components/ui-playground/compare-pane-frame";
import { ComparePaneSummary } from "@/components/ui-playground/compare-pane-settings";
import { useLocalComputerConsent } from "@/hooks/useLocalComputerConsent";
import { mintAuthorizedAgentNonce } from "@/lib/agent-sessions/local-agent-consent";
import { mintAgentSessionNonce } from "@/lib/agent-sessions/agent-session-socket";
import {
  getAgentSessionsStore,
  type AgentSessionsStore,
} from "@/lib/agent-sessions/agent-sessions-store";
import { buildAgentSessionRawDocument } from "@/lib/agent-sessions/agent-session-raw";
import { buildAgentSessionTraceEnvelope } from "@/lib/agent-sessions/agent-session-timeline";
import { pendingApprovals } from "@/lib/agent-sessions/agent-session-view";
import type { RestoreOptions } from "@/lib/agent-sessions/auto-reconnect";
import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import {
  defaultWorkingDirectoryForLocalAgent,
  localAgentCompareLaneStatus,
  localAgentLogo,
  startConfigFor,
  type LocalAgentDescriptor,
} from "@/lib/agent-sessions/local-agents";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";
import { LocalAgentSettings } from "./local-agent-settings";
import { LocalAgentScrollAnchor } from "./local-agent-scroll-anchor";
import { LocalAgentPlanCard, LocalAgentTranscript } from "./local-agent-transcript";
import type { PendingLocalAgentPrompt } from "@/hooks/use-local-agent-comparison";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";

interface LocalAgentPaneProps {
  agent: LocalAgentDescriptor;
  projectId: string;
  store?: AgentSessionsStore;
  sessionId?: string | null;
  onSessionIdChange?: (sessionId: string | null) => void;
  /** A sent message to show while the session starts and takes it. */
  pendingPrompt?: PendingLocalAgentPrompt | null;
  mcpServers?: readonly AgentMcpServer[];
  /** Settings chosen for the next session, by setting id. */
  startChoices?: Readonly<Record<string, string>>;
  onStartChoiceChange?: (id: string, value: string | null) => void;
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
  sharedComposer?: boolean;
  /** Set while the page's own view tabs choose for every pane. */
  viewMode?: Exclude<TraceViewMode, "tools">;
  onViewModeChange?: (mode: Exclude<TraceViewMode, "tools">) => void;
}

function formatStatusLabel(
  connectionKind: "idle" | "connecting" | "open" | "closed",
  sessionState: string | null,
  turnActive: boolean,
  pendingCount: number,
): string {
  if (connectionKind === "connecting") return "Connecting";
  if (connectionKind !== "open") return "Disconnected";
  if (pendingCount > 0 || sessionState === "awaiting_approval")
    return "Needs approval";
  if (sessionState === "starting") return "Starting";
  if (turnActive) return "Working";
  if (sessionState === "running") return "Ready";
  if (sessionState === "stopped") return "Stopped";
  if (sessionState === "crashed") return "Exited";
  return "Idle";
}

export function LocalAgentPane({
  agent,
  projectId,
  store,
  sessionId,
  onSessionIdChange,
  pendingPrompt,
  mcpServers,
  startChoices,
  onStartChoiceChange,
  toolsMetadata,
  toolServerMap,
  sharedComposer,
  viewMode,
  onViewModeChange,
}: LocalAgentPaneProps) {
  const consent = useLocalComputerConsent();
  if (!consent.granted && !sharedComposer) {
    return (
      <ComparePaneFrame className="overflow-auto p-6">
        <LocalComputerConsentGate
          onAllow={consent.grant}
          agentName={agent.label}
          location="playground_agent_sessions"
        />
      </ComparePaneFrame>
    );
  }
  return (
    <ConnectedLocalAgentPane
      key={`${agent.cli}:${projectId}`}
      agent={agent}
      projectId={projectId}
      consentToken={consent.token}
      store={store}
      sessionId={sessionId}
      onSessionIdChange={onSessionIdChange}
      pendingPrompt={pendingPrompt}
      mcpServers={mcpServers}
      startChoices={startChoices}
      onStartChoiceChange={onStartChoiceChange}
      toolsMetadata={toolsMetadata}
      toolServerMap={toolServerMap}
      sharedComposer={sharedComposer}
      viewMode={viewMode}
      onViewModeChange={onViewModeChange}
    />
  );
}

function ConnectedLocalAgentPane({
  agent,
  projectId,
  consentToken,
  store: suppliedStore,
  sessionId: controlledSessionId,
  onSessionIdChange,
  pendingPrompt = null,
  mcpServers = [],
  startChoices: controlledStartChoices,
  onStartChoiceChange,
  toolsMetadata,
  toolServerMap,
  sharedComposer = false,
  viewMode: controlledViewMode,
  onViewModeChange,
}: LocalAgentPaneProps & {
  consentToken: string | null;
}) {
  const [localViewMode, setLocalViewMode] =
    useState<Exclude<TraceViewMode, "tools">>("chat");
  const chosenViewMode = controlledViewMode ?? localViewMode;
  const handleViewModeChange = useCallback(
    (next: TraceViewMode) => {
      if (next === "tools") return;
      if (onViewModeChange) onViewModeChange(next);
      else setLocalViewMode(next);
    },
    [onViewModeChange],
  );
  const [localSessionId, setLocalSessionId] = useState<string | null>(null);
  const sessionId =
    controlledSessionId !== undefined ? controlledSessionId : localSessionId;
  const setSessionId = useCallback(
    (next: string | null) => {
      if (onSessionIdChange) onSessionIdChange(next);
      else setLocalSessionId(next);
    },
    [onSessionIdChange],
  );

  const [ownStartChoices, setOwnStartChoices] = useState<
    Record<string, string>
  >({});
  const startChoices = controlledStartChoices ?? ownStartChoices;
  const setStartChoice = useCallback(
    (id: string, value: string | null) => {
      if (onStartChoiceChange) {
        onStartChoiceChange(id, value);
        return;
      }
      setOwnStartChoices((current) => {
        const next = { ...current };
        if (value === null) delete next[id];
        else next[id] = value;
        return next;
      });
    },
    [onStartChoiceChange],
  );

  const [store] = useState(
    () => suppliedStore ?? getAgentSessionsStore(projectId),
  );
  // Read when the store restores a session after an Inspector restart.
  const restoreOptionsRef = useRef<RestoreOptions>({});
  restoreOptionsRef.current = {
    mcpServers,
    config: startConfigFor(agent, startChoices),
  };
  const getRestoreOptions = useCallback(() => restoreOptionsRef.current, []);
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeSession(
      sessionId,
      listener,
      // New comparison panes connect on send; restored sessions still resume.
      consentToken && (!sharedComposer || sessionId)
        ? () => mintAgentSessionNonce({ projectId, consentToken })
        : undefined,
      getRestoreOptions,
    ),
    [consentToken, getRestoreOptions, projectId, sessionId, sharedComposer, store],
  );
  const snapshot = useSyncExternalStore(subscribe, store.getSnapshot);
  const themeMode = usePreferencesStore((preferences) => preferences.themeMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [inlinePrompt, setInlinePrompt] = useState("");
  const [startError, setStartError] = useState<string | null>(null);

  const entry = sessionId ? (snapshot.sessions[sessionId] ?? null) : null;
  // As in a hosted pane, the view tabs come once there is a conversation.
  const hasTurns =
    entry?.view.items.some((item) => item.kind === "user" || item.kind === "agent") ?? false;
  const showViewTabs = controlledViewMode === undefined && hasTurns;
  const viewMode =
    controlledViewMode !== undefined || hasTurns ? chosenViewMode : "chat";
  const sessionState = entry?.view.state ?? entry?.summary?.state ?? null;
  const ended = sessionState === "stopped" || sessionState === "crashed";
  const connected = snapshot.status.kind === "open";
  const cliStatus = snapshot.agents?.find(
    (candidate) => candidate.id === agent.cli,
  );
  const waitingCount = entry ? pendingApprovals(entry.view).length : 0;
  const turnActive = Boolean(entry?.view.turnActive);
  // The message shows at once; starting a CLI can take several seconds.
  const sessionItems = entry?.view.items;
  const transcriptItems = useMemo<AgentTranscriptItem[]>(() => {
    const items = sessionItems ?? [];
    if (!pendingPrompt) return items;
    const { text, at } = pendingPrompt;
    return [...items, { kind: "user", key: "pending-prompt", text, at }];
  }, [pendingPrompt, sessionItems]);
  const awaitingApproval =
    waitingCount > 0 || sessionState === "awaiting_approval";

  const statusLabel = formatStatusLabel(
    snapshot.status.kind,
    sessionState,
    turnActive,
    waitingCount,
  );
  const turnCompleted =
    connected &&
    sessionState === "running" &&
    !turnActive &&
    !awaitingApproval &&
    localAgentCompareLaneStatus({
      busy: turnActive,
      state: sessionState,
      view: entry?.view,
    }) === "ready";

  const logoSrc = localAgentLogo(agent, themeMode === "dark" ? "dark" : "light");

  const handleConnect = useCallback(() => {
    setStartError(null);
    store.connect(() => mintAuthorizedAgentNonce(projectId), sessionId);
  }, [projectId, sessionId, store]);

  const agentDefaultWorkspace = defaultWorkingDirectoryForLocalAgent(
    snapshot.defaultWorkingDirectory,
    agent.cli,
  );

  const handleQuickStart = useCallback(async () => {
    const existingCwd = entry?.summary?.cwd;
    const cwd =
      existingCwd && existingCwd !== snapshot.defaultWorkingDirectory
        ? existingCwd
        : agentDefaultWorkspace;
    if (!cwd) {
      setSettingsOpen(true);
      return;
    }
    setStartError(null);
    setStarting(true);
    try {
      const created = await store.createSession(
        agent.cli,
        cwd,
        mcpServers.length > 0 ? [...mcpServers] : undefined,
        startConfigFor(agent, startChoices),
      );
      setSessionId(created.id);
    } catch (error) {
      setStartError(
        error instanceof Error
          ? error.message
          : `Couldn't start a ${agent.label} session.`,
      );
    } finally {
      setStarting(false);
    }
  }, [
    agent,
    agentDefaultWorkspace,
    entry?.summary?.cwd,
    mcpServers,
    setSessionId,
    snapshot.defaultWorkingDirectory,
    startChoices,
    store,
  ]);

  const modeOption = useMemo(
    () =>
      entry?.view.config.find(
        (opt): opt is Extract<(typeof entry.view.config)[number], { type: "select" }> =>
          opt.type === "select" &&
          (opt.id === "mode" || opt.category === "mode"),
      ) ?? null,
    [entry?.view.config],
  );

  const activeModeLabel = useMemo(() => {
    if (!modeOption) return null;
    return (
      modeOption.options.find((c) => c.value === modeOption.currentValue)
        ?.name ?? modeOption.currentValue
    );
  }, [modeOption]);

  const activeModelLabel = useMemo(() => {
    const modelOption = entry?.view.config.find(
      (opt) =>
        opt.type === "select" &&
        (opt.id === "model" || opt.category === "model"),
    );
    if (!modelOption || modelOption.type !== "select") {
      return entry?.view.usage?.model ?? null;
    }
    return (
      modelOption.options.find((c) => c.value === modelOption.currentValue)
        ?.name ?? modelOption.currentValue
    );
  }, [entry?.view.config, entry?.view.usage?.model]);

  const cycleMode = useCallback(() => {
    if (!sessionId || !modeOption || modeOption.options.length < 2) return;
    if (!connected || sessionState !== "running" || entry?.view.turnActive) {
      return;
    }
    const currentIndex = modeOption.options.findIndex(
      (choice) => choice.value === modeOption.currentValue,
    );
    const nextChoice =
      modeOption.options[(currentIndex + 1) % modeOption.options.length];
    if (nextChoice) {
      store.setConfigOption(sessionId, modeOption.id, nextChoice.value);
    }
  }, [connected, entry?.view.turnActive, modeOption, sessionId, sessionState, store]);

  const revealKey = useRef<string | null>(null);
  const traceEnvelope = useMemo(
    () =>
      entry ? buildAgentSessionTraceEnvelope(entry.view.events) : null,
    [entry],
  );
  const [traceQuery, setTraceQuery] = useState("");
  const searchedTrace = useMemo(
    () => (traceEnvelope ? searchTrace(traceEnvelope, traceQuery) : null),
    [traceEnvelope, traceQuery],
  );

  const revealInChat = ({ focusSourceIndex, highlightSourceIndices }: TraceRevealSelection) => {
    if (!traceEnvelope) return;
    // A request starts with its user prompt, even if a tool answered first.
    const first = highlightSourceIndices[0] ?? focusSourceIndex;
    const index = traceEnvelope.messages[first]?.role === "user" ? first : focusSourceIndex;
    revealKey.current = traceEnvelope.transcriptKeys[index] ?? null;
    handleViewModeChange("chat");
  };

  const rawDocument = useMemo(
    () => buildAgentSessionRawDocument(entry?.summary ?? null, entry?.view ?? null),
    [entry],
  );

  const canSendInline =
    connected &&
    sessionId !== null &&
    sessionState === "running" &&
    !entry?.view.turnActive;

  const handleInlineSend = () => {
    const text = inlinePrompt.trim();
    if (!text || !canSendInline || !sessionId) return;
    store.prompt(sessionId, text);
    setInlinePrompt("");
  };

  return (
    <ComparePaneFrame role="region" aria-label={`${agent.label} session`}>
      <ComparePaneHeader
        label={agent.label}
        logoSrc={logoSrc}
        actions={
          <>
            <Badge
              variant={sessionState === "crashed" ? "destructive" : "outline"}
              className="gap-1 text-[10px]"
              data-testid={`${agent.testIdPrefix}-status-badge`}
            >
              {snapshot.status.kind === "connecting" ||
              sessionState === "starting" ||
              (turnActive && !awaitingApproval) ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : turnCompleted ? (
                <CircleCheck
                  className="size-3 text-success"
                  data-testid={`${agent.testIdPrefix}-complete-check`}
                  aria-hidden
                />
              ) : null}
              {statusLabel}
            </Badge>
            {/* A running session stops from the pane's close button or its settings. */}
            {!connected || (sharedComposer && (!sessionId || ended)) ? null : !sessionId ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void handleQuickStart()}
                disabled={starting || cliStatus?.installed === false}
              >
                <Play className="mr-1 size-3" aria-hidden />
                {starting ? "Starting…" : "Start"}
              </Button>
            ) : ended ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    store.reconnect(sessionId, {
                      mcpServers,
                      config: startConfigFor(agent, startChoices),
                    })
                  }
                >
                  <RotateCcw className="mr-1 size-3" aria-hidden />
                  Reconnect
                </Button>
                {sessionState === "crashed" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => void handleQuickStart()}
                    disabled={starting || cliStatus?.installed === false}
                  >
                    <Play className="mr-1 size-3" aria-hidden />
                    {starting ? "Starting…" : "New session"}
                  </Button>
                ) : null}
              </>
            ) : null}
            <LocalAgentSettings
              key={sessionId}
              agent={agent}
              store={store}
              snapshot={snapshot}
              entry={entry}
              sessionId={sessionId}
              mcpServers={mcpServers}
              startChoices={startChoices}
              onStartChoiceChange={setStartChoice}
              onSessionStarted={setSessionId}
              onSelectSession={setSessionId}
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
            />
          </>
        }
      />

      {/* Pane settings hold the rest: mode, usage, servers and folder. */}
      <ComparePaneSummary modelName={activeModelLabel ?? agent.modelName} />

      {showViewTabs ? (
        <ChatTraceViewModeHeaderBar
          mode={viewMode}
          onModeChange={handleViewModeChange}
          compact
        />
      ) : null}

      {snapshot.status.kind === "closed" ? (
        <div
          role="alert"
          className="m-3 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1">{snapshot.status.message}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleConnect}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {startError || snapshot.notice ? (
        <div
          role="alert"
          className="m-3 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1">
            {startError ?? snapshot.notice}
          </span>
          {snapshot.notice ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => store.dismissNotice()}
            >
              Dismiss
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {viewMode === "timeline" ? (
          traceEnvelope && searchedTrace ? (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3">
              <div className="flex shrink-0 justify-end">
                <TraceReplayButton
                  label={agent.label}
                  trace={traceEnvelope}
                  viewerProps={{
                    onRevealNavigateToChat: revealInChat,
                    timelinePromptLayout: "requests",
                  }}
                />
              </div>
              <TraceSearchField value={traceQuery} onChange={setTraceQuery} matches={searchedTrace.matches} />
              <TraceViewer
                trace={searchedTrace.envelope}
                traceStartedAtMs={traceEnvelope.traceStartedAtMs}
                traceEndedAtMs={traceEnvelope.traceEndedAtMs}
                forcedViewMode="timeline"
                onRevealNavigateToChat={revealInChat}
                timelinePromptLayout="requests"
                traceDetailPlacement="auto"
                hideToolbar
                fillContent
              />
            </div>
          ) : (
            <LiveTraceTimelineEmptyState testId={`${agent.testIdPrefix}-trace-empty`} />
          )
        ) : viewMode === "raw" ? (
          <div className="h-full overflow-auto p-3" data-testid={`${agent.testIdPrefix}-raw-view`}>
            <ScrollableJsonView value={rawDocument} />
          </div>
        ) : !connected && !pendingPrompt ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <img
              src={logoSrc}
              alt=""
              className="size-8 object-contain"
              aria-hidden
            />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {snapshot.status.kind === "closed" ? `${agent.label} disconnected` : snapshot.status.kind === "idle" ? `Start local ${agent.label}` : `Connecting local ${agent.label}`}
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                {snapshot.status.kind === "closed"
                  ? "Use Retry to connect again."
                  : snapshot.status.kind === "idle" ? "Send a message to connect and start this client." : "Connecting to this machine using your saved authorization."}
              </p>
            </div>
            {snapshot.status.kind === "connecting" ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Connecting" />
            ) : null}
          </div>
        ) : !sessionId && !pendingPrompt ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {sharedComposer
                  ? `Send a message to ${agent.label}`
                  : `Start a ${agent.label} session`}
              </p>
              {cliStatus && !cliStatus.installed ? (
                <p className="max-w-xs text-xs text-destructive">
                  {agent.label} was not found on PATH. Install with{" "}
                  <code className="font-mono">{cliStatus.installHint}</code>.
                </p>
              ) : (
                <p className="max-w-xs text-xs text-muted-foreground">
                  {sharedComposer
                    ? "Your first message starts this client automatically."
                    : <>Uses {agent.signIn} in the selected working folder.</>}
                </p>
              )}
            </div>
            {!sharedComposer ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleQuickStart()}
                  disabled={starting || cliStatus?.installed === false}
                >
                  {starting ? "Starting…" : "Start session"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSettingsOpen(true)}
                >
                  Settings
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            <StickToBottom
              className="relative flex min-h-0 flex-1 flex-col"
              resize="smooth"
              initial="instant"
            >
              <div className="relative min-h-0 flex-1">
                <StickToBottom.Content
                  scrollClassName="absolute inset-0 overflow-y-auto"
                  className="px-3 py-3"
                >
                  <div className="space-y-3">
                    {entry?.view.plan?.length ? (
                      <LocalAgentPlanCard entries={entry.view.plan} />
                    ) : null}
                    <LocalAgentTranscript
                      agent={agent}
                      items={transcriptItems}
                      turnActive={turnActive || pendingPrompt !== null}
                      awaitingApproval={awaitingApproval}
                      toolsMetadata={toolsMetadata}
                      toolServerMap={toolServerMap}
                      onSendFollowUp={(text) => {
                        if (sessionId) store.prompt(sessionId, text);
                      }}
                      onDecide={(requestId, outcome) => {
                        if (sessionId) store.decide(sessionId, requestId, outcome);
                      }}
                    />
                    <LocalAgentScrollAnchor
                      revealKey={revealKey}
                      anchorKey={`${sessionId}:${transcriptItems.filter((item) => item.kind === "user").length}:${turnActive ? "1" : "0"}`}
                    />
                  </div>
                </StickToBottom.Content>
                <ScrollToBottomButton />
              </div>
            </StickToBottom>
            {!sharedComposer && !ended ? (
              <div className="shrink-0 space-y-2 border-t border-border/60 p-3">
                {inlinePrompt.startsWith("/") &&
                !inlinePrompt.includes(" ") &&
                (entry?.view.commands.length ?? 0) > 0 ? (
                  <div
                    role="listbox"
                    aria-label={`${agent.label} slash commands`}
                    data-testid={`${agent.testIdPrefix}-slash-menu`}
                    className="max-h-36 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground"
                  >
                    {(entry?.view.commands ?? [])
                      .filter((cmd) =>
                        cmd.name
                          .toLowerCase()
                          .startsWith(inlinePrompt.slice(1).toLowerCase()),
                      )
                      .slice(0, 8)
                      .map((cmd) => (
                        <button
                          key={cmd.name}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className="flex w-full items-start justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                          onClick={() => setInlinePrompt(`/${cmd.name} `)}
                        >
                          <span className="font-mono font-medium">
                            /{cmd.name}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {cmd.description}
                          </span>
                        </button>
                      ))}
                  </div>
                ) : null}
                <Textarea
                  value={inlinePrompt}
                  rows={2}
                  placeholder={
                    sessionState === "starting"
                      ? `Waiting for ${agent.label} to start…`
                      : `Ask ${agent.label} (type / for commands)`
                  }
                  aria-label={`Prompt for ${agent.label}`}
                  onChange={(event) => setInlinePrompt(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Tab" && event.shiftKey) {
                      event.preventDefault();
                      cycleMode();
                      return;
                    }
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      handleInlineSend();
                    }
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate text-[11px] text-muted-foreground">
                    {activeModeLabel
                      ? `${activeModeLabel} · Shift+Tab to cycle`
                      : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {entry?.view.turnActive ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (sessionId) store.cancel(sessionId);
                        }}
                      >
                        Cancel
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canSendInline || !inlinePrompt.trim()}
                      onClick={handleInlineSend}
                    >
                      Send
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </ComparePaneFrame>
  );
}
