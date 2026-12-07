import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { MemoizedMarkdown } from "@/components/chat-v2/thread/memomized-markdown";
import type {
  AgentPlanEntry,
  AgentTranscriptItem,
} from "@/lib/agent-sessions/agent-session-view";
import type { AgentApprovalOutcome } from "@/shared/agent-session-trace";

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function CopilotPlanCard({ entries }: { entries: AgentPlanEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <div className="rounded-md border border-border/60 bg-muted/20 p-2.5 text-xs">
      <p className="mb-1.5 font-medium text-foreground">Plan</p>
      <ul className="space-y-1">
        {entries.map((entry, index) => (
          <li
            key={`${entry.content}-${index}`}
            className="flex items-start gap-2 text-muted-foreground"
          >
            <Badge variant="outline" className="shrink-0 text-[10px]">
              {entry.status.replace("_", " ")}
            </Badge>
            <span className="min-w-0 flex-1 text-foreground">
              {entry.content}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CopilotTranscript({
  items,
  onDecide,
}: {
  items: AgentTranscriptItem[];
  onDecide: (requestId: string, outcome: AgentApprovalOutcome) => void;
}) {
  if (items.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        Send a message to start a Copilot thread.
      </p>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      {items.map((item) => {
        switch (item.kind) {
          case "user":
            return (
              <div
                key={item.key}
                className="ml-6 rounded-lg bg-muted/60 px-3 py-2 text-foreground"
              >
                <p className="whitespace-pre-wrap break-words text-sm">
                  {item.text}
                </p>
              </div>
            );

          case "agent":
            return (
              <div
                key={item.key}
                className="min-w-0 space-y-1 text-sm text-foreground"
              >
                <MemoizedMarkdown content={item.text} />
              </div>
            );

          case "thought":
            return (
              <details
                key={item.key}
                className="rounded-md border border-border/50 bg-muted/20 px-2.5 py-1.5 text-xs text-muted-foreground"
              >
                <summary className="cursor-pointer font-medium">
                  Reasoning
                </summary>
                <p className="mt-1.5 whitespace-pre-wrap break-words">
                  {item.text}
                </p>
              </details>
            );

          case "tool":
            return (
              <details
                key={item.key}
                className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-xs"
              >
                <summary className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="truncate font-mono font-medium text-foreground">
                    {item.title}
                  </span>
                  {item.status ? (
                    <Badge
                      variant={
                        item.status === "failed" ? "destructive" : "outline"
                      }
                      className="shrink-0 text-[10px]"
                    >
                      {item.status.replace("_", " ")}
                    </Badge>
                  ) : null}
                </summary>
                <div className="mt-2 space-y-2">
                  {item.locations?.length ? (
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {item.locations.join(", ")}
                    </p>
                  ) : null}
                  {item.rawInput !== undefined ? (
                    <pre className="max-h-40 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px] text-foreground">
                      {formatJson(item.rawInput)}
                    </pre>
                  ) : null}
                  {item.diffs?.length ? (
                    <div className="space-y-1.5">
                      {item.diffs.map((diff, index) => (
                        <div
                          key={`${diff.path}-${index}`}
                          className="rounded border border-border/50 bg-background p-2 font-mono text-[11px]"
                        >
                          <p className="mb-1 font-medium text-foreground">
                            {diff.path}
                            {diff.truncated ? " (truncated)" : ""}
                          </p>
                          <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-muted-foreground">
                            {diff.newText}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {item.output ? (
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] text-foreground">
                      {item.output}
                    </pre>
                  ) : item.rawOutput !== undefined ? (
                    <pre className="max-h-40 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px] text-foreground">
                      {formatJson(item.rawOutput)}
                    </pre>
                  ) : null}
                </div>
              </details>
            );

          case "approval":
            return (
              <div
                key={item.key}
                className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs"
              >
                <p className="font-medium text-foreground">
                  {item.title || "Approval requested"}
                </p>
                {item.outcome ? (
                  <p className="text-muted-foreground">
                    {item.outcome.outcome === "cancelled"
                      ? "Cancelled"
                      : (() => {
                          const selectedId = item.outcome.optionId;
                          return `Selected: ${
                            item.options.find(
                              (opt) => opt.optionId === selectedId,
                            )?.name ?? selectedId
                          }`;
                        })()}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {item.options.map((option) => (
                      <Button
                        key={option.optionId}
                        size="sm"
                        variant={
                          option.kind.startsWith("allow")
                            ? "default"
                            : "outline"
                        }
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
                )}
              </div>
            );

          case "turn_end":
            return item.stopReason !== "end_turn" ? (
              <p
                key={item.key}
                className="text-[11px] text-muted-foreground"
              >
                Turn ended: {item.stopReason}
              </p>
            ) : null;

          case "error":
            return (
              <div
                key={item.key}
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {item.message}
              </div>
            );

          case "ended":
            return (
              <p key={item.key} className="text-xs text-muted-foreground">
                Session {item.state}
                {item.reason ? `: ${item.reason}` : "."}
              </p>
            );
        }
      })}
    </div>
  );
}
