/**
 * Folds a session's persisted trace events (`shared/agent-session-trace.ts`)
 * into what the Agents panel shows: one ordered transcript of messages,
 * thoughts, tool calls and approvals, plus the latest plan and the session's
 * state. Pure, so a replay after reconnect rebuilds the same view.
 *
 * Events are applied in `seq` order and an event at or below `lastSeq` is
 * ignored, which makes a replay that overlaps live events harmless.
 */
import type {
  AgentActivityKind,
  AgentApprovalOutcome,
  AgentAvailableCommand,
  AgentPermissionOption,
  AgentSessionConfigOption,
  AgentSessionState,
  AgentStopReason,
  AgentToolDiff,
  AgentTraceEvent,
  AgentUsageCost,
} from "@/shared/agent-session-trace";

type ToolCallEvent = Extract<AgentTraceEvent, { type: "tool_call" }>;
type PlanEvent = Extract<AgentTraceEvent, { type: "plan" }>;

export type AgentPlanEntry = PlanEvent["entries"][number];

export type AgentTranscriptItem =
  | { kind: "user"; key: string; text: string }
  | { kind: "agent"; key: string; text: string; messageId?: string }
  | { kind: "thought"; key: string; text: string }
  | {
      kind: "tool";
      key: string;
      toolCallId: string;
      title: string;
      toolKind?: ToolCallEvent["kind"];
      status?: ToolCallEvent["status"];
      locations?: string[];
      rawInput?: unknown;
      output?: string;
      diffs?: AgentToolDiff[];
      rawOutput?: unknown;
    }
  | {
      kind: "approval";
      key: string;
      requestId: string;
      toolCallId: string;
      title?: string;
      options: AgentPermissionOption[];
      outcome?: AgentApprovalOutcome;
    }
  | { kind: "turn_end"; key: string; stopReason: AgentStopReason }
  | { kind: "error"; key: string; message: string }
  | { kind: "ended"; key: string; state: AgentSessionState; reason?: string };

export interface AgentSessionUsage {
  used: number;
  size: number;
  cost?: AgentUsageCost;
  model?: string;
}

export interface AgentTurnUsageSummary {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  thoughtTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
}

export interface AgentSessionView {
  sessionId: string;
  lastSeq: number;
  state: AgentSessionState | null;
  items: AgentTranscriptItem[];
  events: AgentTraceEvent[];
  plan: AgentPlanEntry[] | null;
  configOptions: AgentSessionConfigOption[];
  availableCommands: AgentAvailableCommand[];
  activity: AgentActivityKind | null;
  usage: AgentSessionUsage | null;
  lastTurnUsage: AgentTurnUsageSummary | null;
  title: string | null;
  /** A prompt was sent and its turn has not ended yet. */
  turnActive: boolean;
}

export function emptyAgentSessionView(sessionId: string): AgentSessionView {
  return {
    sessionId,
    lastSeq: 0,
    state: null,
    items: [],
    events: [],
    plan: null,
    configOptions: [],
    availableCommands: [],
    activity: null,
    usage: null,
    lastTurnUsage: null,
    title: null,
    turnActive: false,
  };
}

/** The open approval requests, oldest first. */
export function pendingApprovals(
  view: AgentSessionView,
): Extract<AgentTranscriptItem, { kind: "approval" }>[] {
  return view.items.filter(
    (item): item is Extract<AgentTranscriptItem, { kind: "approval" }> =>
      item.kind === "approval" && item.outcome === undefined,
  );
}

function replaceAt(
  items: AgentTranscriptItem[],
  index: number,
  item: AgentTranscriptItem,
): AgentTranscriptItem[] {
  const next = items.slice();
  next[index] = item;
  return next;
}

function findLastIndex(
  items: AgentTranscriptItem[],
  match: (item: AgentTranscriptItem) => boolean,
): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (match(items[i])) return i;
  }
  return -1;
}

function foldItems(
  items: AgentTranscriptItem[],
  event: AgentTraceEvent,
): AgentTranscriptItem[] {
  const key = `${event.seq}`;
  const last = items[items.length - 1];
  switch (event.type) {
    case "user_message":
      return [...items, { kind: "user", key, text: event.text }];
    case "agent_message_chunk": {
      // Consecutive chunks of one message stream into one bubble.
      if (
        last?.kind === "agent" &&
        (event.messageId === undefined || last.messageId === event.messageId)
      ) {
        return replaceAt(items, items.length - 1, {
          ...last,
          text: last.text + event.text,
        });
      }
      return [
        ...items,
        {
          kind: "agent",
          key,
          text: event.text,
          ...(event.messageId ? { messageId: event.messageId } : {}),
        },
      ];
    }
    case "agent_thought_chunk":
      if (last?.kind === "thought") {
        return replaceAt(items, items.length - 1, {
          ...last,
          text: last.text + event.text,
        });
      }
      return [...items, { kind: "thought", key, text: event.text }];
    case "tool_call": {
      const index = findLastIndex(
        items,
        (item) => item.kind === "tool" && item.toolCallId === event.toolCallId,
      );
      const base = {
        kind: "tool" as const,
        key,
        toolCallId: event.toolCallId,
        title: event.title,
        toolKind: event.kind,
        status: event.status,
        locations: event.locations,
        rawInput: event.rawInput,
      };
      if (index === -1) return [...items, base];
      const existing = items[index];
      return replaceAt(items, index, {
        ...existing,
        ...base,
        key: existing.key,
      });
    }
    case "tool_call_update": {
      const index = findLastIndex(
        items,
        (item) => item.kind === "tool" && item.toolCallId === event.toolCallId,
      );
      const existing = index === -1 ? undefined : items[index];
      const tool =
        existing?.kind === "tool"
          ? existing
          : {
              kind: "tool" as const,
              key,
              toolCallId: event.toolCallId,
              title: event.title ?? "Tool call",
            };
      const updated: AgentTranscriptItem = {
        ...tool,
        ...(event.title !== undefined ? { title: event.title } : {}),
        ...(event.status !== undefined ? { status: event.status } : {}),
        ...(event.locations !== undefined
          ? { locations: event.locations }
          : {}),
        ...(event.rawInput !== undefined ? { rawInput: event.rawInput } : {}),
        ...(event.text !== undefined ? { output: event.text } : {}),
        ...(event.diffs !== undefined ? { diffs: event.diffs } : {}),
        ...(event.rawOutput !== undefined
          ? { rawOutput: event.rawOutput }
          : {}),
      };
      return index === -1
        ? [...items, updated]
        : replaceAt(items, index, updated);
    }
    case "permission_request":
      return [
        ...items,
        {
          kind: "approval",
          key,
          requestId: event.requestId,
          toolCallId: event.toolCallId,
          title: event.title,
          options: event.options,
        },
      ];
    case "permission_resolved": {
      const index = findLastIndex(
        items,
        (item) =>
          item.kind === "approval" && item.requestId === event.requestId,
      );
      const existing = index === -1 ? undefined : items[index];
      if (existing?.kind !== "approval") return items;
      return replaceAt(items, index, { ...existing, outcome: event.outcome });
    }
    case "turn_end":
      return [
        ...items,
        { kind: "turn_end", key, stopReason: event.stopReason },
      ];
    case "error":
      return [...items, { kind: "error", key, message: event.message }];
    case "state_changed":
      if (event.state === "stopped" || event.state === "crashed") {
        return [
          ...items,
          { kind: "ended", key, state: event.state, reason: event.reason },
        ];
      }
      return items;
    case "plan":
    case "session_config":
    case "available_commands":
    case "activity":
    case "usage":
    case "turn_usage":
    case "session_info":
      return items;
  }
}

export function applyAgentTraceEvent(
  view: AgentSessionView,
  event: AgentTraceEvent,
): AgentSessionView {
  if (event.seq <= view.lastSeq) return view;
  const items = foldItems(view.items, event);
  const events = [...view.events, event];
  let {
    state,
    plan,
    configOptions,
    availableCommands,
    activity,
    usage,
    lastTurnUsage,
    title,
    turnActive,
  } = view;
  switch (event.type) {
    case "user_message":
      turnActive = true;
      break;
    // A failed turn records an error instead of a turn end.
    case "turn_end":
    case "error":
      turnActive = false;
      activity = null;
      break;
    case "plan":
      plan = event.entries;
      break;
    case "session_config":
      configOptions = event.options;
      break;
    case "available_commands":
      availableCommands = event.commands;
      break;
    case "activity":
      if (!event.agentId) {
        activity = event.kind;
      }
      break;
    case "usage":
      usage = {
        used: event.used,
        size: event.size,
        ...(event.cost ? { cost: event.cost } : {}),
        ...(event.model ? { model: event.model } : {}),
      };
      break;
    case "turn_usage":
      lastTurnUsage = {
        ...(event.inputTokens !== undefined
          ? { inputTokens: event.inputTokens }
          : {}),
        ...(event.outputTokens !== undefined
          ? { outputTokens: event.outputTokens }
          : {}),
        ...(event.totalTokens !== undefined
          ? { totalTokens: event.totalTokens }
          : {}),
        ...(event.thoughtTokens !== undefined
          ? { thoughtTokens: event.thoughtTokens }
          : {}),
        ...(event.cachedReadTokens !== undefined
          ? { cachedReadTokens: event.cachedReadTokens }
          : {}),
        ...(event.cachedWriteTokens !== undefined
          ? { cachedWriteTokens: event.cachedWriteTokens }
          : {}),
      };
      break;
    case "session_info":
      title = event.title;
      break;
    case "state_changed":
      state = event.state;
      if (event.state === "stopped" || event.state === "crashed") {
        turnActive = false;
        activity = null;
      }
      break;
    default:
      break;
  }
  return {
    ...view,
    lastSeq: event.seq,
    items,
    events,
    state,
    plan,
    configOptions,
    availableCommands,
    activity,
    usage,
    lastTurnUsage,
    title,
    turnActive,
  };
}
