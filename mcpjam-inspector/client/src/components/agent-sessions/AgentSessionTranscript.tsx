/**
 * The transcript of one local coding-agent session: messages, thoughts, tool
 * calls and approval requests in the order the agent produced them. Approval
 * requests that are still open carry their option buttons; the CLI waits for
 * one of them.
 */
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import type {
  AgentApprovalOutcome,
  AgentPermissionOption,
} from "@/shared/agent-session-trace";
import type {
  AgentPlanEntry,
  AgentTranscriptItem,
} from "@/lib/agent-sessions/agent-session-view";
import { MemoizedMarkdown } from "@/components/chat-v2/thread/memomized-markdown";
import { AgentToolCall } from "./AgentToolCall";

const STOP_REASON_LABEL: Record<string, string> = {
  max_tokens: "The agent stopped at its token limit.",
  max_turn_requests: "The agent stopped at its request limit for one turn.",
  refusal: "The agent declined this request.",
  cancelled: "Turn cancelled.",
};

function outcomeLabel(
  outcome: AgentApprovalOutcome,
  options: AgentPermissionOption[],
): string {
  if (outcome.outcome === "cancelled") return "Cancelled";
  return (
    options.find((option) => option.optionId === outcome.optionId)?.name ??
    "Answered"
  );
}

function ApprovalItem({
  item,
  onDecide,
}: {
  item: Extract<AgentTranscriptItem, { kind: "approval" }>;
  onDecide: (requestId: string, outcome: AgentApprovalOutcome) => void;
}) {
  const open = item.outcome === undefined;
  return (
    <div
      className={cn(
        "space-y-2 rounded-md border px-3 py-2 text-xs",
        open && "border-warning bg-warning/10",
      )}
      data-testid="agent-approval"
    >
      <div className="font-medium">
        {item.title ?? "The agent asks for permission"}
      </div>
      {open ? (
        <div className="flex flex-wrap gap-1.5">
          {item.options.map((option) => (
            <Button
              key={option.optionId}
              size="sm"
              variant={option.kind.startsWith("allow") ? "default" : "outline"}
              onClick={() =>
                onDecide(item.requestId, {
                  outcome: "selected",
                  optionId: option.optionId,
                })
              }
            >
              {option.name}
            </Button>
          ))}
        </div>
      ) : (
        <div className="text-muted-foreground">
          {outcomeLabel(item.outcome ?? { outcome: "cancelled" }, item.options)}
        </div>
      )}
    </div>
  );
}

export function AgentPlan({ entries }: { entries: AgentPlanEntry[] }) {
  return (
    <ol
      className="space-y-0.5 rounded-md border px-3 py-2 text-xs"
      data-testid="agent-plan"
    >
      {entries.map((entry, index) => (
        <li
          key={`${index}:${entry.content}`}
          className={cn(
            entry.status === "completed" &&
              "text-muted-foreground line-through",
            entry.status === "in_progress" && "font-medium",
          )}
        >
          {entry.content}
        </li>
      ))}
    </ol>
  );
}

function TranscriptItem({
  item,
  cwd,
  onDecide,
}: {
  item: AgentTranscriptItem;
  cwd?: string;
  onDecide: (requestId: string, outcome: AgentApprovalOutcome) => void;
}) {
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-6 rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">
          {item.text}
        </div>
      );
    case "agent":
      return (
        <div className="text-sm break-words" data-testid="agent-message">
          <MemoizedMarkdown content={item.text} hideFromReplay />
        </div>
      );
    case "thought":
      return (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Thinking</summary>
          <div className="mt-1 whitespace-pre-wrap break-words">
            {item.text}
          </div>
        </details>
      );
    case "tool":
      return <AgentToolCall item={item} cwd={cwd} />;
    case "approval":
      return <ApprovalItem item={item} onDecide={onDecide} />;
    case "turn_end": {
      const label = STOP_REASON_LABEL[item.stopReason];
      return label ? (
        <div className="text-xs text-muted-foreground">{label}</div>
      ) : null;
    }
    case "error":
      return (
        <div className="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive">
          {item.message}
        </div>
      );
    case "ended":
      return (
        <div className="text-xs text-muted-foreground">
          {item.state === "crashed"
            ? `The agent exited unexpectedly${item.reason ? `: ${item.reason}` : "."} Start a new session to continue.`
            : "Session ended."}
        </div>
      );
  }
}

export function AgentSessionTranscript({
  items,
  cwd,
  onDecide,
}: {
  items: AgentTranscriptItem[];
  /** The session folder, for showing paths relative to it. */
  cwd?: string;
  onDecide: (requestId: string, outcome: AgentApprovalOutcome) => void;
}) {
  if (items.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Send a prompt to start working with the agent.
      </p>
    );
  }
  return (
    <div className="space-y-3" data-testid="agent-transcript">
      {items.map((item) => (
        <TranscriptItem
          key={item.key}
          item={item}
          cwd={cwd}
          onDecide={onDecide}
        />
      ))}
    </div>
  );
}
