import { StickToBottom } from "use-stick-to-bottom";
import { useMemo, type ReactNode } from "react";
import type { TraceViewMode } from "@/components/evals/trace-view-mode-tabs";
import type { AgentClientSnapshot } from "@/lib/agent-session-client";
import { TraceTimeline } from "@/components/evals/trace-timeline";
import { TraceRawView } from "@/components/evals/trace-raw-view";
import { buildAgentSessionTimeline } from "@/lib/agent-session-timeline";
import { buildAgentSessionRaw } from "@/lib/agent-session-raw";
import { AgentSessionTranscript } from "./agent-session-transcript";

function emptySessionMessage(
  state: AgentClientSnapshot,
  sharedComposer: boolean,
  agentName: string,
): string {
  if (state.connection !== "connected") {
    return state.connection === "offline"
      ? state.session
        ? `Reconnect to continue this ${agentName} session.`
        : `Connect ${agentName} to work in a local folder.`
      : `Connecting to ${agentName}…`;
  }
  if (state.pending === "create" || state.session?.state === "starting")
    return `Starting the ${agentName} session…`;
  if (state.session?.state === "stopped" || state.session?.state === "crashed")
    return "Reconnect to continue this conversation, or start a new session in settings.";
  if (!state.session)
    return state.defaultWorkingDirectory
      ? "Start a session in your MCPJam workspace. You can choose another folder in settings."
      : `Choose a local folder to start a ${agentName} session.`;
  if (state.view.busy || state.pending === "prompt")
    return `${agentName} is working…`;
  return sharedComposer
    ? "Send a shared message to start this session."
    : "Send a message to start this session.";
}

export function AgentSessionView({
  agentName,
  mode,
  state,
  sharedComposer = false,
  emptyAction,
}: {
  agentName: string;
  mode: Exclude<TraceViewMode, "tools">;
  state: AgentClientSnapshot;
  sharedComposer?: boolean;
  emptyAction?: ReactNode;
}) {
  const timeline = useMemo(
    () =>
      mode === "timeline" ? buildAgentSessionTimeline(state.view.events) : null,
    [mode, state.view.events],
  );
  const raw = useMemo(
    () => (mode === "raw" ? buildAgentSessionRaw(state.view.events) : null),
    [mode, state.view.events],
  );
  if (raw) {
    return (
      <div
        aria-label={`${agentName} raw events`}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-3 ph-no-capture"
        data-private
      >
        <p className="mb-2 shrink-0 text-xs text-muted-foreground">
          System prompt and tool definitions are not exposed by this {agentName} connection.
        </p>
        <TraceRawView trace={raw} />
      </div>
    );
  }
  if (timeline) {
    return (
      <div
        aria-label={`${agentName} trace`}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-3 ph-no-capture"
        data-private
      >
        {timeline.spans.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
            Send a message to see {agentName}'s steps and tool activity here.
          </div>
        ) : (
          <TraceTimeline
            recordedSpans={timeline.spans}
            transcriptMessages={timeline.messages}
            transcriptMessageCount={timeline.messages.length}
            traceStartedAtMs={timeline.startedAt}
            turnRuntimeByPromptIndex={timeline.runtimes}
            hideToolbar
            showStepRows
            promptLayout="flat"
            fillContent
            detailPlacement="below"
          />
        )}
      </div>
    );
  }
  return (
    <div
      aria-label={`${agentName} chat`}
      className="relative m-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[1.25rem] border border-border/50"
    >
      {state.view.items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-8 text-center text-sm text-muted-foreground">
          <p>{emptySessionMessage(state, sharedComposer, agentName)}</p>
          {emptyAction}
        </div>
      ) : (
        <StickToBottom
          className="h-full overflow-auto"
          resize="smooth"
          initial="instant"
        >
          <StickToBottom.Content>
            <AgentSessionTranscript
              items={state.view.items}
              agentName={agentName}
            />
          </StickToBottom.Content>
        </StickToBottom>
      )}
    </div>
  );
}
