import type { AgentImage } from "@/shared/agent-session-image";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";

export type AgentTranscriptItem =
  | { id: number; type: "image"; images: AgentImage[] }
  | { id: number; type: "user" | "assistant" | "thought"; text: string }
  | {
      id: number;
      type: "tool";
      toolCallId: string;
      title: string;
      status: string;
      input?: unknown;
      output?: unknown;
      text?: string;
      locations?: string[];
      images?: AgentImage[];
    }
  | {
      id: number;
      type: "plan";
      entries: Extract<AgentTraceEvent, { type: "plan" }>["entries"];
    };
export type AgentPermission = Extract<
  AgentTraceEvent,
  { type: "permission_request" }
>;

export interface AgentSessionView {
  lastSeq: number;
  items: AgentTranscriptItem[];
  events: AgentTraceEvent[];
  approvals: AgentPermission[];
  busy: boolean;
}

export function emptyAgentView(): AgentSessionView {
  return { lastSeq: 0, items: [], events: [], approvals: [], busy: false };
}

/** Only persisted events change the transcript, including after a reconnect. */
export function applyAgentEvent(
  view: AgentSessionView,
  event: AgentTraceEvent,
): AgentSessionView {
  if (event.seq <= view.lastSeq) return view;
  const next = {
    ...view,
    events: [...view.events],
    items: [...view.items],
  };
  appendAgentEvent(next, event);
  return next;
}

/** Replay into a fresh accumulator without copying the full history per chunk. */
export function buildAgentSessionView(
  events: readonly AgentTraceEvent[],
): AgentSessionView {
  const view = emptyAgentView();
  const tools = new Map<string, number>();
  for (const event of events) appendAgentEvent(view, event, tools);
  return view;
}

function appendAgentEvent(
  next: AgentSessionView,
  event: AgentTraceEvent,
  tools?: Map<string, number>,
): void {
  if (event.seq <= next.lastSeq) return;
  next.lastSeq = event.seq;
  next.events.push(event);
  switch (event.type) {
    case "user_message":
      next.items.push({ id: event.seq, type: "user", text: event.text });
      next.busy = true;
      break;
    case "agent_message_chunk":
    case "agent_thought_chunk": {
      const type =
        event.type === "agent_message_chunk" ? "assistant" : "thought";
      const last = next.items.at(-1);
      const images = event.type === "agent_message_chunk" ? event.images : undefined;
      const text =
        event.text ||
        (event.type === "agent_message_chunk" && event.contentType && !images?.length
          ? `[${event.contentType} content]`
          : "");
      if (text && last?.type === type)
        next.items[next.items.length - 1] = { ...last, text: last.text + text };
      else if (text) next.items.push({ id: event.seq, type, text });
      if (images?.length) next.items.push({ id: event.seq, type: "image", images });
      break;
    }
    case "tool_call":
      if (!tools?.has(event.toolCallId))
        tools?.set(event.toolCallId, next.items.length);
      next.items.push({
        id: event.seq,
        type: "tool",
        toolCallId: event.toolCallId,
        title: event.title,
        status: event.status ?? "pending",
        input: event.rawInput,
        locations: event.locations,
        images: event.images,
      });
      break;
    case "tool_call_update": {
      const index = tools
        ? (tools.get(event.toolCallId) ?? -1)
        : next.items.findIndex(
            (item) =>
              item.type === "tool" && item.toolCallId === event.toolCallId,
          );
      const existing = next.items[index];
      const tool: Extract<AgentTranscriptItem, { type: "tool" }> =
        existing?.type === "tool"
          ? existing
          : {
              id: event.seq,
              type: "tool",
              toolCallId: event.toolCallId,
              title: event.toolCallId,
              status: "pending",
            };
      const updated = {
        ...tool,
        title: event.title ?? tool.title,
        status: event.status ?? tool.status,
        text: event.text ?? tool.text,
        output: event.rawOutput ?? tool.output,
        images: event.images ?? tool.images,
      };
      if (index < 0) {
        tools?.set(event.toolCallId, next.items.length);
        next.items.push(updated);
      } else next.items[index] = updated;
      break;
    }
    case "plan":
      next.items.push({ id: event.seq, type: "plan", entries: event.entries });
      break;
    case "permission_request":
      next.approvals = [...next.approvals, event];
      break;
    case "permission_resolved": {
      const approval = next.approvals.find(
        (item) => item.requestId === event.requestId,
      );
      const outcome = event.outcome;
      const kind =
        outcome.outcome === "selected"
          ? approval?.options.find(
              (option) => option.optionId === outcome.optionId,
            )?.kind
          : null;
      if (outcome.outcome === "cancelled" || kind?.startsWith("reject_")) {
        next.items = next.items.map((item) =>
          item.type === "tool" && item.toolCallId === approval?.toolCallId
            ? { ...item, status: "denied" }
            : item,
        );
      }
      next.approvals = next.approvals.filter(
        (approval) => approval.requestId !== event.requestId,
      );
      break;
    }
    case "turn_end":
    case "error":
      next.busy = false;
      next.items = finishOutstandingTools(
        next.items,
        event.type === "turn_end" && event.stopReason === "cancelled"
          ? "cancelled"
          : "ended",
      );
      break;
    case "state_changed":
      if (event.state === "stopped" || event.state === "crashed") {
        next.busy = false;
        next.approvals = [];
        next.items = finishOutstandingTools(next.items, event.state);
      }
      break;
  }
}

function finishOutstandingTools(
  items: AgentTranscriptItem[],
  status: string,
): AgentTranscriptItem[] {
  return items.map((item) =>
    item.type === "tool" &&
    (item.status === "pending" || item.status === "in_progress")
      ? { ...item, status }
      : item,
  );
}
