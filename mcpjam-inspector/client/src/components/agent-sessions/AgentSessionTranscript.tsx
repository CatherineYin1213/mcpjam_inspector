/**
 * The transcript of one local coding-agent session: messages, thoughts, tool
 * calls and approval requests in the order the agent produced them. Approval
 * requests that are still open carry their option buttons; the CLI waits for
 * one of them.
 */
import { Badge } from "@mcpjam/design-system/badge";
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

const STOP_REASON_LABEL: Record<string, string> = {
  max_tokens: "The agent stopped at its token limit.",
  max_turn_requests: "The agent stopped at its request limit for one turn.",
  refusal: "The agent declined this request.",
  cancelled: "Turn cancelled.",
};

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch (error) {
    // A value JSON cannot hold (a cycle): show its string form instead.
    console.debug("[agent-sessions] could not format a tool value", error);
    return String(value);
  }
}

function CodeBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="space-y-1">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <pre className="max-h-64 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] whitespace-pre-wrap break-words">
        {stringify(value)}
      </pre>
    </div>
  );
}

function ToolItem({
  item,
}: {
  item: Extract<AgentTranscriptItem, { kind: "tool" }>;
}) {
  const failed = item.status === "failed";
  return (
    <details
      className="rounded-md border px-2 py-1.5 text-xs"
      data-testid="agent-tool-call"
    >
      <summary className="flex cursor-pointer items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">
          {item.title}
        </span>
        {item.status ? (
          <Badge variant={failed ? "destructive" : "outline"}>
            {item.status.replace("_", " ")}
          </Badge>
        ) : null}
      </summary>
      <div className="mt-2 space-y-2">
        {item.locations?.length ? (
          <div className="font-mono text-[11px] text-muted-foreground">
            {item.locations.join("\n")}
          </div>
        ) : null}
        {item.rawInput !== undefined ? (
          <CodeBlock label="Input" value={item.rawInput} />
        ) : null}
        {item.output !== undefined ? (
          <CodeBlock label="Output" value={item.output} />
        ) : item.rawOutput !== undefined ? (
          <CodeBlock label="Output" value={item.rawOutput} />
        ) : null}
      </div>
    </details>
  );
}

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
  onDecide,
}: {
  item: AgentTranscriptItem;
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
        <div className="text-sm whitespace-pre-wrap break-words">
          {item.text}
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
      return <ToolItem item={item} />;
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
  onDecide,
}: {
  items: AgentTranscriptItem[];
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
        <TranscriptItem key={item.key} item={item} onDecide={onDecide} />
      ))}
    </div>
  );
}
