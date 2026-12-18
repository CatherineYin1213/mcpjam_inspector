import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { formatMessageDateTime, formatMessageTime } from "@mcpjam/chat-ui";
import { CopyMessageAction } from "@/components/chat-v2/shared/copy-message-action";
import { MemoizedMarkdown } from "@/components/chat-v2/thread/memomized-markdown";
import { WidgetReplay } from "@/components/chat-v2/thread/widget-replay";
import { callTool, type ToolServerMap } from "@/lib/apis/mcp-tools-api";
import type {
  AgentPlanEntry,
  AgentTranscriptItem,
} from "@/lib/agent-sessions/agent-session-view";
import {
  COPILOT_AGENT,
  type LocalAgentDescriptor,
} from "@/lib/agent-sessions/local-agents";
import type {
  AgentApprovalOutcome,
  AgentToolDiff,
} from "@/shared/agent-session-trace";
import {
  AgentSessionImages,
  isTruncatedImageOutput,
} from "./agent-session-images";
import {
  mapLocalAgentToolState,
  normalizeLocalAgentToolInput,
  normalizeLocalAgentToolOutput,
  resolveLocalAgentMcpAppTool,
} from "./local-agent-mcp-app";

const MAX_INLINE_SVG_CHARS = 256 * 1024;
const INLINE_MARKDOWN_LINK_OR_CODE =
  /(`+[^`\n]*`+)|!?\[((?:\\.|[^\[\]\\])*)\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g;

export interface LocalAgentSvgPreview {
  path: string;
  filename: string;
  dataUrl: string;
}

function fileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

function decodePathComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeLocalFileRef(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (/^(?:https?|mailto|tel|data|javascript|vbscript):/i.test(trimmed)) {
    return null;
  }
  let candidate = trimmed;
  if (/^file:\/\//i.test(candidate)) {
    candidate = candidate.slice("file://".length);
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    return null;
  }
  candidate = candidate.split(/[?#]/, 1)[0] ?? "";
  candidate = decodePathComponent(candidate)
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  return candidate || null;
}

/**
 * Extracts a safe data-URL SVG preview from a tool diff. Rendering an SVG via
 * `<img src="data:image/svg+xml;...">` runs in static image mode (no scripts,
 * no DOM access, no external subresource fetches).
 */
export function buildSvgPreviewFromDiff(
  diff: AgentToolDiff,
): LocalAgentSvgPreview | null {
  if (diff.truncated) return null;
  if (!diff.path.toLowerCase().endsWith(".svg")) return null;
  const text = diff.newText;
  if (!text || text.length > MAX_INLINE_SVG_CHARS) return null;
  const match = text.match(/<svg\b[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0].trim();
  if (!/\bxmlns\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return {
    path: diff.path,
    filename: fileBasename(diff.path),
    dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  };
}

/**
 * Collects normalized paths and basenames created or touched by tools in this
 * transcript so relative links to those files can be formatted as inline code
 * instead of triggering Streamdown's `[blocked]` marker.
 */
export function collectSessionFileRefs(
  items: readonly AgentTranscriptItem[],
): Set<string> {
  const refs = new Set<string>();
  const addPath = (rawPath: string) => {
    const normalized = normalizeLocalFileRef(rawPath);
    if (!normalized) return;
    refs.add(normalized);
    refs.add(fileBasename(normalized));
  };
  for (const item of items) {
    if (item.kind !== "tool") continue;
    for (const loc of item.locations ?? []) addPath(loc);
    for (const diff of item.diffs ?? []) addPath(diff.path);
  }
  return refs;
}

function formatInlineCode(label: string): string {
  const clean = label.replace(/[\r\n]+/g, " ").trim();
  if (!clean.includes("`")) return `\`${clean}\``;
  return `\`\` ${clean} \`\``;
}

/**
 * Rewrites markdown links that point to files produced by tools in this
 * session (e.g. `[dog.svg](dog.svg)` or `[dog.svg](file:///.../dog.svg)`) into
 * inline code. All other URLs pass through untouched to Streamdown's sanitizer.
 */
export function rewriteSessionFileLinks(
  markdown: string,
  sessionFileRefs: ReadonlySet<string>,
): string {
  if (sessionFileRefs.size === 0 || !markdown.includes("](")) return markdown;
  const lines = markdown.split("\n");
  let inFence = false;
  let fenceMarker = "";
  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s*(```+|~~~+)/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        if (!inFence) {
          inFence = true;
          fenceMarker = marker;
        } else if (marker === fenceMarker) {
          inFence = false;
          fenceMarker = "";
        }
        return line;
      }
      if (inFence) return line;
      return line.replace(
        INLINE_MARKDOWN_LINK_OR_CODE,
        (
          whole,
          code: string | undefined,
          label: string,
          href: string,
        ) => {
          if (code !== undefined) return whole;
          const normalized = normalizeLocalFileRef(href);
          if (!normalized) return whole;
          const base = fileBasename(normalized);
          if (!sessionFileRefs.has(normalized) && !sessionFileRefs.has(base)) {
            return whole;
          }
          const displayLabel = label.trim() || base;
          return formatInlineCode(displayLabel);
        },
      );
    })
    .join("\n");
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function LocalAgentPlanCard({ entries }: { entries: AgentPlanEntry[] }) {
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

export function LocalAgentTranscript({
  items,
  onDecide,
  turnActive = false,
  awaitingApproval = false,
  toolsMetadata,
  toolServerMap,
  onSendFollowUp,
  agent = COPILOT_AGENT,
}: {
  /** Names the agent in the transcript's own text; Copilot when omitted. */
  agent?: Pick<LocalAgentDescriptor, "label" | "testIdPrefix">;
  items: AgentTranscriptItem[];
  onDecide: (requestId: string, outcome: AgentApprovalOutcome) => void;
  turnActive?: boolean;
  awaitingApproval?: boolean;
  toolsMetadata?: Record<string, Record<string, unknown>>;
  toolServerMap?: ToolServerMap;
  onSendFollowUp?: (text: string) => void;
}) {
  const [fullscreenWidgetId, setFullscreenWidgetId] = useState<string | null>(
    null,
  );
  const sessionFileRefs = useMemo(
    () => collectSessionFileRefs(items),
    [items],
  );

  if (items.length === 0 && !turnActive) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        Send a message to start a {agent.label} thread.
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
                data-agent-message={item.key}
                className="group/user-message flex flex-col items-end gap-1"
              >
                <div className="max-w-[85%] rounded-lg border border-border/60 bg-muted px-3 py-2 text-foreground">
                  <p className="whitespace-pre-wrap break-words text-sm">
                    {item.text}
                  </p>
                </div>
                {/* As in a hosted chat: the time and Copy show on hover. */}
                <div className="flex items-center gap-1 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/user-message:opacity-100">
                  <time
                    dateTime={new Date(item.at).toISOString()}
                    title={formatMessageDateTime(item.at)}
                    className="px-1 text-xs tabular-nums text-muted-foreground"
                  >
                    {formatMessageTime(item.at)}
                  </time>
                  <CopyMessageAction getText={() => item.text} />
                </div>
              </div>
            );

          case "agent": {
            const safeMarkdown = rewriteSessionFileLinks(
              item.text,
              sessionFileRefs,
            );
            return (
              <div
                key={item.key}
                data-agent-message={item.key}
                className="min-w-0 space-y-2 text-sm text-foreground"
              >
                {safeMarkdown ? (
                  <MemoizedMarkdown content={safeMarkdown} lineBreaks />
                ) : null}
                {item.images?.length ? (
                  <AgentSessionImages
                    images={item.images}
                    agentName={agent.label}
                  />
                ) : null}
              </div>
            );
          }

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

          case "tool": {
            const isRunning =
              item.status === "pending" || item.status === "in_progress";
            const svgPreviews = (item.diffs ?? [])
              .map(buildSvgPreviewFromDiff)
              .filter(
                (preview): preview is LocalAgentSvgPreview => preview !== null,
              );
            const mcpApp =
              item.status !== "failed"
                ? resolveLocalAgentMcpAppTool(
                    item.title,
                    toolsMetadata,
                    toolServerMap,
                  )
                : null;
            return (
              <div key={item.key} className="space-y-2">
                <details data-agent-message={item.key} className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-xs">
                  <summary className="flex cursor-pointer items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {isRunning ? (
                        <Loader2
                          className="size-3 shrink-0 animate-spin text-pending"
                          aria-hidden
                        />
                      ) : null}
                      <span className="truncate font-mono font-medium text-foreground">
                        {item.title}
                      </span>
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
                    ) : null}
                    {item.rawOutput !== undefined &&
                      item.rawOutput !== item.output &&
                      !item.images?.length &&
                      !isTruncatedImageOutput(item.rawOutput) ? (
                      <pre className="max-h-40 overflow-auto rounded bg-muted/50 p-2 font-mono text-[11px] text-foreground">
                        {formatJson(item.rawOutput)}
                      </pre>
                    ) : null}
                  </div>
                </details>
                {item.images?.length ? (
                  <AgentSessionImages
                    images={item.images}
                    agentName={agent.label}
                  />
                ) : isTruncatedImageOutput(item.rawOutput) ? (
                  <p className="text-xs text-muted-foreground">
                    Image data was truncated before image preview support was
                    added. Ask {agent.label} to generate it again to preview it
                    here.
                  </p>
                ) : null}
                {mcpApp ? (
                  <div data-testid={`${agent.testIdPrefix}-mcp-app-widget`}>
                    <WidgetReplay
                      serverId={mcpApp.serverId}
                      toolName={mcpApp.toolName}
                      toolCallId={item.toolCallId}
                      toolState={mapLocalAgentToolState(item.status)}
                      toolInput={normalizeLocalAgentToolInput(item.rawInput)}
                      toolOutput={normalizeLocalAgentToolOutput(item)}
                      rawOutput={normalizeLocalAgentToolOutput(item)}
                      toolMetadata={mcpApp.toolMetadata}
                      toolsMetadata={toolsMetadata}
                      toolServerMap={toolServerMap}
                      onSendFollowUp={onSendFollowUp}
                      onCallTool={(toolName, params) =>
                        callTool(mcpApp.serverId, toolName, params)
                      }
                      pipWidgetId={null}
                      fullscreenWidgetId={fullscreenWidgetId}
                      onRequestFullscreen={setFullscreenWidgetId}
                      onExitFullscreen={() => setFullscreenWidgetId(null)}
                    />
                  </div>
                ) : null}
                {svgPreviews.map((preview, index) => (
                  <figure
                    key={`${preview.path}-${index}`}
                    data-testid={`${agent.testIdPrefix}-svg-preview`}
                    className="overflow-hidden rounded-md border border-border/60 bg-background p-2"
                  >
                    <img
                      src={preview.dataUrl}
                      alt={preview.filename}
                      className="max-h-72 w-full rounded object-contain"
                    />
                    <figcaption className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground">
                      {preview.filename}
                    </figcaption>
                  </figure>
                ))}
              </div>
            );
          }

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
      {turnActive ? (
        <div
          role="status"
          aria-live="polite"
          data-testid={`${agent.testIdPrefix}-working-indicator`}
          className="flex items-center gap-2 py-1 text-xs text-muted-foreground"
        >
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-pending"
            aria-hidden
          />
          <span>
            {awaitingApproval
              ? "Waiting for approval…"
              : `${agent.label} is working…`}
          </span>
        </div>
      ) : null}
    </div>
  );
}
