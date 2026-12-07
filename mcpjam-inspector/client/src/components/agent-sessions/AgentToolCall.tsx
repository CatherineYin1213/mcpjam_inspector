/**
 * One tool call in a local coding-agent transcript, drawn the way the Claude
 * Code terminal draws it: a status dot, the tool's own name and its main
 * argument (`Bash(npm test)`, `Edit(src/app.ts)`), then the result under a
 * `⎿` gutter. File changes render as a line diff. Agents that report no
 * tool name (or tools without a known argument) fall back to the ACP title.
 */
import { cn } from "@mcpjam/design-system/cn";
import type { AgentToolDiff } from "@/shared/agent-session-trace";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";
import { diffLines, relativeTo, toolHeadline } from "./agent-tool-format";

type ToolItem = Extract<AgentTranscriptItem, { kind: "tool" }>;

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

/** Claude Code fences command output; the gutter already sets it apart. */
function unfence(text: string): string {
  const match = /^```[\w-]*\n([\s\S]*?)\n?```$/.exec(text.trim());
  return match ? match[1] : text;
}

const MAX_PREVIEW_LINES = 12;

function StatusDot({ status }: { status: ToolItem["status"] }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-1.5 inline-block size-2 shrink-0 rounded-full",
        status === "completed" && "bg-success",
        status === "failed" && "bg-destructive",
        (status === "in_progress" || status === "pending" || !status) &&
          "animate-pulse bg-muted-foreground",
      )}
    />
  );
}

function DiffView({ diff, cwd }: { diff: AgentToolDiff; cwd?: string }) {
  const lines = diffLines(diff.oldText, diff.newText);
  const added = lines.filter((line) => line.kind === "add").length;
  const removed = lines.filter((line) => line.kind === "remove").length;
  return (
    <div className="overflow-hidden rounded-md border" data-testid="agent-tool-diff">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-2 py-1 font-mono text-[11px]">
        <span className="min-w-0 flex-1 truncate">{relativeTo(diff.path, cwd)}</span>
        <span className="text-muted-foreground">
          {diff.oldText === null ? "new file · " : ""}+{added} −{removed}
        </span>
      </div>
      <pre className="max-h-72 overflow-auto font-mono text-[11px] leading-[1.45]">
        {lines.map((line, index) => (
          <div
            key={index}
            className={cn(
              "px-2 whitespace-pre-wrap break-words",
              line.kind === "add" && "bg-success/15",
              line.kind === "remove" && "bg-destructive/10 text-destructive",
              line.kind === "gap" && "text-muted-foreground",
            )}
          >
            <span aria-hidden className="mr-2 inline-block w-2 select-none">
              {line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}
            </span>
            {line.text}
          </div>
        ))}
      </pre>
      {diff.truncated ? (
        <div className="border-t px-2 py-1 text-[11px] text-muted-foreground">
          This change was too large to show in full.
        </div>
      ) : null}
    </div>
  );
}

export function AgentToolCall({ item, cwd }: { item: ToolItem; cwd?: string }) {
  const { name, argument } = toolHeadline(item, cwd);
  const output =
    item.output !== undefined
      ? unfence(item.output)
      : item.rawOutput !== undefined
        ? stringify(item.rawOutput)
        : undefined;
  const outputLines = output?.split("\n") ?? [];
  const preview = outputLines.slice(0, MAX_PREVIEW_LINES).join("\n");
  const hidden = outputLines.length - MAX_PREVIEW_LINES;
  return (
    <div className="space-y-1 text-xs" data-testid="agent-tool-call">
      <div className="flex items-start gap-2">
        <StatusDot status={item.status} />
        <div className="min-w-0 flex-1 font-mono">
          <span className="font-semibold">{name}</span>
          {argument ? (
            <span className="break-all text-muted-foreground">({argument})</span>
          ) : null}
          {item.status === "failed" ? (
            <span className="ml-2 text-destructive">failed</span>
          ) : null}
        </div>
      </div>
      {item.diffs?.length || output ? (
        <div className="ml-4 flex gap-2">
          <span aria-hidden className="select-none font-mono text-muted-foreground">
            ⎿
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            {item.diffs?.map((diff) => (
              <DiffView key={diff.path} diff={diff} cwd={cwd} />
            ))}
            {output ? (
              <pre
                className={cn(
                  "font-mono text-[11px] whitespace-pre-wrap break-words",
                  item.status === "failed"
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {preview}
                {hidden > 0 ? `\n… +${hidden} lines` : ""}
              </pre>
            ) : null}
          </div>
        </div>
      ) : null}
      {item.rawInput !== undefined && !item.diffs?.length ? (
        <details className="ml-4">
          <summary className="cursor-pointer text-[11px] text-muted-foreground">
            Input
          </summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] whitespace-pre-wrap break-words">
            {stringify(item.rawInput)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
