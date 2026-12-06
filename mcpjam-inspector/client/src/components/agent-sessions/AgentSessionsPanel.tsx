/**
 * The Agents rail: drive a coding-agent CLI installed on this machine (Claude
 * Code, Codex, ...) over the local agent-sessions socket, and watch its
 * messages, tool calls and permission requests as they happen.
 *
 * Connecting is an explicit gesture, like opening the local terminal: the
 * socket can start processes on this machine, so the panel never opens it on
 * its own. Sessions keep running on the server when the rail closes; the
 * store resumes them on the next connect.
 */
import { useCallback, useState, useSyncExternalStore } from "react";
import { Bot } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { Textarea } from "@mcpjam/design-system/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { PaneMessage } from "@/components/computer/PaneMessage";
import { mintAgentSessionNonce } from "@/lib/agent-sessions/agent-session-socket";
import {
  getAgentSessionsStore,
  type AgentSessionEntry,
  type AgentSessionsStore,
} from "@/lib/agent-sessions/agent-sessions-store";
import { pendingApprovals } from "@/lib/agent-sessions/agent-session-view";
import type { AgentAvailability } from "@/shared/agent-session-protocol";
import { AgentSessionStartForm } from "./AgentSessionStartForm";
import { AgentPlan, AgentSessionTranscript } from "./AgentSessionTranscript";

const STATE_LABEL: Record<string, string> = {
  starting: "Starting",
  running: "Running",
  awaiting_approval: "Needs approval",
  stopped: "Stopped",
  crashed: "Exited",
};

function sessionLabel(
  entry: AgentSessionEntry,
  agents: AgentAvailability[] | null,
) {
  const cli = entry.summary?.cli;
  const name =
    agents?.find((agent) => agent.id === cli)?.displayName ?? cli ?? "Agent";
  const folder = entry.summary?.cwd.split("/").filter(Boolean).pop();
  return folder ? `${name} · ${folder}` : name;
}

function Composer({
  store,
  entry,
}: {
  store: AgentSessionsStore;
  entry: AgentSessionEntry;
}) {
  const [text, setText] = useState("");
  const { view } = entry;
  const state = view.state ?? entry.summary?.state ?? "starting";
  const ended = state === "stopped" || state === "crashed";
  const canSend = !ended && state !== "starting" && !view.turnActive;

  const send = () => {
    const prompt = text.trim();
    if (!prompt || !canSend) return;
    store.prompt(view.sessionId, prompt);
    setText("");
  };

  if (ended) return null;
  return (
    <div className="shrink-0 space-y-2 border-t px-3 py-2">
      <Textarea
        value={text}
        rows={3}
        placeholder={
          state === "starting"
            ? "Waiting for the agent to start…"
            : "Ask the agent"
        }
        aria-label="Prompt"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            send();
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        {view.turnActive ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => store.cancel(view.sessionId)}
          >
            Cancel turn
          </Button>
        ) : null}
        <Button size="sm" onClick={send} disabled={!canSend || !text.trim()}>
          Send
        </Button>
      </div>
    </div>
  );
}

function SessionView({
  store,
  entry,
}: {
  store: AgentSessionsStore;
  entry: AgentSessionEntry;
}) {
  const { view } = entry;
  const state = view.state ?? entry.summary?.state ?? "starting";
  const waiting = pendingApprovals(view).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5 text-xs">
        <Badge variant={state === "crashed" ? "destructive" : "outline"}>
          {STATE_LABEL[state] ?? state}
        </Badge>
        {waiting > 0 ? (
          <span className="text-muted-foreground">
            {waiting === 1
              ? "1 request waiting"
              : `${waiting} requests waiting`}
          </span>
        ) : null}
        <span
          className="min-w-0 flex-1 truncate font-mono text-muted-foreground"
          title={entry.summary?.cwd}
        >
          {entry.summary?.cwd}
        </span>
        {state !== "stopped" && state !== "crashed" ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => store.stop(view.sessionId)}
          >
            Stop
          </Button>
        ) : null}
      </div>
      {/* Reversed so the scroll position stays pinned to the newest output. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-3 py-2">
        <div className="space-y-3">
          {view.plan?.length ? <AgentPlan entries={view.plan} /> : null}
          <AgentSessionTranscript
            items={view.items}
            onDecide={(requestId, outcome) =>
              store.decide(view.sessionId, requestId, outcome)
            }
          />
        </div>
      </div>
      <Composer store={store} entry={entry} />
    </div>
  );
}

export function AgentSessionsPanel({
  projectId,
  consentGranted,
  consentToken,
}: {
  projectId: string | null;
  consentGranted: boolean;
  consentToken: string | null;
}) {
  if (!projectId) {
    return (
      <PaneMessage dashed>
        <span>Open a project to run coding agents on this machine.</span>
      </PaneMessage>
    );
  }
  if (!consentGranted) {
    return (
      <PaneMessage dashed>
        <span
          data-testid="agent-sessions-unconsented"
          className="px-4 text-center"
        >
          This machine isn&apos;t authorized yet. Open the Computer tab to allow
          agents to run here.
        </span>
      </PaneMessage>
    );
  }
  return (
    <ConnectedPanel
      key={projectId}
      store={getAgentSessionsStore(projectId)}
      projectId={projectId}
      consentToken={consentToken}
    />
  );
}

function ConnectedPanel({
  store,
  projectId,
  consentToken,
}: {
  store: AgentSessionsStore;
  projectId: string;
  consentToken: string | null;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [creating, setCreating] = useState(false);
  const connect = useCallback(
    () =>
      store.connect(() => mintAgentSessionNonce({ projectId, consentToken })),
    [store, projectId, consentToken],
  );

  const { status, agents, sessions, activeSessionId, notice } = snapshot;
  if (status.kind === "idle" || status.kind === "closed") {
    return (
      <div className="flex h-full flex-col gap-3 p-3">
        <PaneMessage dashed>
          <Bot className="size-5 text-muted-foreground" aria-hidden />
          <span className="max-w-72 px-4 text-center">
            {status.kind === "closed"
              ? status.message
              : "Run Claude Code, Codex and other coding agents installed on this machine."}
          </span>
          <Button size="sm" onClick={connect}>
            {status.kind === "closed" ? "Reconnect" : "Connect"}
          </Button>
        </PaneMessage>
      </div>
    );
  }
  if (status.kind === "connecting") {
    return (
      <PaneMessage>
        <span role="status">Connecting…</span>
      </PaneMessage>
    );
  }

  const sessionIds = Object.keys(sessions);
  const active = activeSessionId ? sessions[activeSessionId] : undefined;
  const showForm = creating || !active;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sessionIds.length > 0 ? (
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <Select
            value={showForm ? "" : (activeSessionId ?? "")}
            onValueChange={(value) => {
              setCreating(false);
              store.select(value);
            }}
          >
            <SelectTrigger
              className="h-8 min-w-0 flex-1 text-xs"
              aria-label="Session"
            >
              <SelectValue placeholder="New session" />
            </SelectTrigger>
            <SelectContent>
              {sessionIds.map((id) => (
                <SelectItem key={id} value={id}>
                  {sessionLabel(sessions[id], agents)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {!showForm ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCreating(true)}
            >
              New
            </Button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <div
          role="alert"
          className="mx-3 mt-2 flex items-start gap-2 rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive"
        >
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            className="underline"
            onClick={() => store.dismissNotice()}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {showForm || !active ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <AgentSessionStartForm
            agents={agents}
            onStart={async (cli, cwd) => {
              await store.start(cli, cwd);
              setCreating(false);
            }}
            onCancel={active ? () => setCreating(false) : undefined}
          />
        </div>
      ) : (
        <SessionView store={store} entry={active} />
      )}
    </div>
  );
}
