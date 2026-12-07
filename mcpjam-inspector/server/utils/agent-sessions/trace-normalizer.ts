/**
 * ACP → Inspector trace events.
 *
 * Folds the ACP updates an agent sends (`session/update` notifications,
 * `session/request_permission` requests and the `session/prompt` stop
 * reason) into the one event schema in `shared/agent-session-trace.ts`.
 * Pure functions: no I/O, no state, so every agent goes through exactly the
 * same mapping.
 *
 * Updates that carry nothing a trace shows (available commands, mode and
 * config changes, usage, session info) normalize to `null` and are dropped.
 */
import type {
  ContentBlock,
  RequestPermissionRequest,
  SessionConfigOption,
  SessionModeState,
  SessionUpdate,
  ToolCallContent,
} from "@agentclientprotocol/sdk";
import type {
  AgentActivityKind,
  AgentSessionConfigChoice,
  AgentSessionConfigOption,
  AgentToolDiff,
  AgentTraceEventBody,
} from "../../../shared/agent-session-trace.js";

/** Largest serialized tool input/output kept per event. */
export const MAX_RAW_JSON_CHARS = 32_000;
/** Largest tool output text kept per event. */
export const MAX_TOOL_TEXT_CHARS = 64_000;
/** Largest diff text kept per file. */
export const MAX_DIFF_TEXT_CHARS = 32_000;
/** Maximum file diffs kept on one tool update. */
export const MAX_TOOL_DIFFS = 16;

/**
 * Vendor JSON, bounded. Anything larger than the cap, or not serializable,
 * becomes a truncated string preview so one huge tool result cannot bloat
 * the store or the socket.
 */
export function boundJson(value: unknown): unknown {
  if (value === undefined) return undefined;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    return {
      unserializable: error instanceof Error ? error.message : String(error),
    };
  }
  if (serialized === undefined) return undefined;
  if (serialized.length <= MAX_RAW_JSON_CHARS) return value;
  return {
    truncated: true,
    preview: serialized.slice(0, MAX_RAW_JSON_CHARS),
  };
}

function bound(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** Text of a content block, plus its type when it is not text. */
function contentText(block: ContentBlock): {
  text: string;
  contentType?: string;
} {
  switch (block.type) {
    case "text":
      return { text: block.text };
    case "resource_link":
      return { text: block.uri, contentType: block.type };
    case "resource":
      return {
        text: "text" in block.resource ? block.resource.text : block.resource.uri,
        contentType: block.type,
      };
    case "image":
    case "audio":
      return { text: "", contentType: block.type };
  }
}

/** Readable text of a tool call's content: text blocks and diff paths. */
function toolContentText(
  content: readonly ToolCallContent[] | null | undefined,
): string | undefined {
  if (!content?.length) return undefined;
  const parts = content.map((item) => {
    switch (item.type) {
      case "content":
        return contentText(item.content).text;
      case "diff":
        return `diff: ${item.path}`;
      case "terminal":
        return `terminal: ${item.terminalId}`;
    }
  });
  const text = parts.filter(Boolean).join("\n");
  return text ? bound(text, MAX_TOOL_TEXT_CHARS) : undefined;
}

/** Extract bounded file diffs from tool call content blocks. */
function toolContentDiffs(
  content: readonly ToolCallContent[] | null | undefined,
): AgentToolDiff[] | undefined {
  if (!content?.length) return undefined;
  const diffs: AgentToolDiff[] = [];
  for (const item of content) {
    if (item.type !== "diff") continue;
    if (diffs.length >= MAX_TOOL_DIFFS) break;
    const oldRaw = item.oldText ?? undefined;
    const newRaw = item.newText;
    const oldTruncated =
      oldRaw !== undefined && oldRaw.length > MAX_DIFF_TEXT_CHARS;
    const newTruncated = newRaw.length > MAX_DIFF_TEXT_CHARS;
    diffs.push({
      path: item.path,
      ...(oldRaw !== undefined
        ? {
            oldText: oldTruncated
              ? oldRaw.slice(0, MAX_DIFF_TEXT_CHARS)
              : oldRaw,
          }
        : {}),
      newText: newTruncated ? newRaw.slice(0, MAX_DIFF_TEXT_CHARS) : newRaw,
      ...(oldTruncated || newTruncated ? { truncated: true } : {}),
    });
  }
  return diffs.length > 0 ? diffs : undefined;
}

/** Normalize ACP `configOptions` (or legacy `modes`) into flat select options. */
export interface LegacyModelState {
  currentModelId: string;
  availableModels: ReadonlyArray<{
    modelId: string;
    name: string;
    description?: string | null;
  }>;
}

export function normalizeSessionConfigOptions(
  configOptions: readonly SessionConfigOption[] | null | undefined,
  modes?: SessionModeState | null,
  models?: LegacyModelState | null,
): AgentSessionConfigOption[] {
  const normalized: AgentSessionConfigOption[] = [];
  if (configOptions && configOptions.length > 0) {
    for (const option of configOptions) {
      if (option.type === "select") {
        const choices: AgentSessionConfigChoice[] = [];
        for (const item of option.options) {
          if ("options" in item) {
            for (const sub of item.options) {
              choices.push({
                value: sub.value,
                name: sub.name,
                ...(sub.description ? { description: sub.description } : {}),
              });
            }
          } else {
            choices.push({
              value: item.value,
              name: item.name,
              ...(item.description ? { description: item.description } : {}),
            });
          }
        }
        normalized.push({
          id: option.id,
          name: option.name,
          ...(option.description ? { description: option.description } : {}),
          ...(option.category ? { category: option.category } : {}),
          currentValue: option.currentValue,
          options: choices,
        });
      } else if (option.type === "boolean") {
        normalized.push({
          id: option.id,
          name: option.name,
          ...(option.description ? { description: option.description } : {}),
          ...(option.category ? { category: option.category } : {}),
          currentValue: option.currentValue ? "true" : "false",
          options: [
            { value: "true", name: "On" },
            { value: "false", name: "Off" },
          ],
        });
      }
    }
  } else if (modes && modes.availableModes.length > 0) {
    normalized.push({
      id: "mode",
      name: "Mode",
      category: "mode",
      currentValue: modes.currentModeId,
      options: modes.availableModes.map((mode) => ({
        value: mode.id,
        name: mode.name,
        ...(mode.description ? { description: mode.description } : {}),
      })),
    });
  }

  const hasModelOption = normalized.some(
    (opt) => opt.id === "model" || opt.category === "model",
  );
  if (!hasModelOption && models && models.availableModels.length > 0) {
    normalized.unshift({
      id: "model",
      name: "Model",
      category: "model",
      currentValue: models.currentModelId,
      options: models.availableModels.map((model) => ({
        value: model.modelId,
        name: model.name,
        ...(model.description ? { description: model.description } : {}),
      })),
    });
  }

  return normalized;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Normalize token usage returned on a completed `session/prompt` response
 * into a persisted `turn_usage` trace event.
 */
export function normalizePromptUsage(usage: unknown): AgentTraceEventBody | null {
  if (!usage || typeof usage !== "object") return null;
  const record = usage as Record<string, unknown>;
  const inputTokens = nonNegativeNumber(record.inputTokens);
  const outputTokens = nonNegativeNumber(record.outputTokens);
  const totalTokens = nonNegativeNumber(record.totalTokens);
  const thoughtTokens = nonNegativeNumber(record.thoughtTokens);
  const cachedReadTokens = nonNegativeNumber(record.cachedReadTokens);
  const cachedWriteTokens = nonNegativeNumber(record.cachedWriteTokens);
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    thoughtTokens === undefined &&
    cachedReadTokens === undefined &&
    cachedWriteTokens === undefined
  ) {
    return null;
  }
  return {
    type: "turn_usage",
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtTokens } : {}),
    ...(cachedReadTokens !== undefined ? { cachedReadTokens } : {}),
    ...(cachedWriteTokens !== undefined ? { cachedWriteTokens } : {}),
    raw: boundJson(usage),
  };
}

const COPILOT_ACTIVITY_TYPE: Record<string, AgentActivityKind> = {
  "assistant.turn_start": "turn_start",
  "assistant.idle": "assistant_idle",
  "session.idle": "session_idle",
};

/**
 * Normalize Copilot CLI's ACP extension notification
 * (`github.com/copilot/sessionEvent`) into a trace `activity` event.
 */
export function normalizeCopilotSessionEvent(params: {
  type?: unknown;
  data?: unknown;
  agentId?: unknown;
}): AgentTraceEventBody | null {
  if (typeof params.type !== "string") return null;
  const kind = COPILOT_ACTIVITY_TYPE[params.type];
  if (!kind) return null;
  const data =
    params.data && typeof params.data === "object"
      ? (params.data as Record<string, unknown>)
      : undefined;
  const aborted = typeof data?.aborted === "boolean" ? data.aborted : undefined;
  const agentId =
    typeof params.agentId === "string" && params.agentId.length > 0
      ? params.agentId
      : undefined;
  return {
    type: "activity",
    kind,
    ...(aborted !== undefined ? { aborted } : {}),
    ...(agentId ? { agentId } : {}),
  };
}

export function normalizeSessionUpdate(
  update: SessionUpdate,
): AgentTraceEventBody | null {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const { text, contentType } = contentText(update.content);
      return {
        type: "agent_message_chunk",
        text,
        ...(contentType ? { contentType } : {}),
        ...(update.messageId ? { messageId: update.messageId } : {}),
      };
    }
    case "agent_thought_chunk":
      return {
        type: "agent_thought_chunk",
        text: contentText(update.content).text,
      };
    case "tool_call":
      return {
        type: "tool_call",
        toolCallId: update.toolCallId,
        title: update.title,
        ...(update.kind ? { kind: update.kind } : {}),
        ...(update.status ? { status: update.status } : {}),
        ...(update.locations?.length
          ? { locations: update.locations.map((location) => location.path) }
          : {}),
        ...(update.rawInput !== undefined
          ? { rawInput: boundJson(update.rawInput) }
          : {}),
      };
    case "tool_call_update": {
      const text = toolContentText(update.content);
      const diffs = toolContentDiffs(update.content);
      return {
        type: "tool_call_update",
        toolCallId: update.toolCallId,
        ...(update.title ? { title: update.title } : {}),
        ...(update.status ? { status: update.status } : {}),
        ...(update.locations?.length
          ? { locations: update.locations.map((location) => location.path) }
          : {}),
        ...(update.rawInput !== undefined
          ? { rawInput: boundJson(update.rawInput) }
          : {}),
        ...(text ? { text } : {}),
        ...(diffs ? { diffs } : {}),
        ...(update.rawOutput !== undefined
          ? { rawOutput: boundJson(update.rawOutput) }
          : {}),
      };
    }
    case "plan":
      return {
        type: "plan",
        entries: update.entries.map(({ content, priority, status }) => ({
          content,
          priority,
          status,
        })),
      };
    case "config_option_update": {
      const options = normalizeSessionConfigOptions(update.configOptions);
      return { type: "session_config", options };
    }
    case "available_commands_update":
      return {
        type: "available_commands",
        commands: update.availableCommands.map((command) => ({
          name: command.name,
          description: command.description,
          ...(command.input?.hint ? { inputHint: command.input.hint } : {}),
        })),
      };
    case "usage_update": {
      const used = nonNegativeNumber(update.used);
      const size = nonNegativeNumber(update.size);
      if (used === undefined || size === undefined) return null;
      const cost =
        update.cost &&
        typeof update.cost.amount === "number" &&
        Number.isFinite(update.cost.amount) &&
        typeof update.cost.currency === "string" &&
        update.cost.currency.length > 0
          ? { amount: update.cost.amount, currency: update.cost.currency }
          : undefined;
      return {
        type: "usage",
        used,
        size,
        ...(cost ? { cost } : {}),
      };
    }
    case "session_info_update": {
      const title =
        typeof update.title === "string" ? update.title.trim() : "";
      if (!title) return null;
      return { type: "session_info", title };
    }
    default:
      // User message echoes (the Inspector records its own prompt) and
      // unhandled updates are dropped.
      return null;
  }
}

export function normalizePermissionRequest(
  requestId: string,
  params: RequestPermissionRequest,
): AgentTraceEventBody {
  return {
    type: "permission_request",
    requestId,
    toolCallId: params.toolCall.toolCallId,
    ...(params.toolCall.title ? { title: params.toolCall.title } : {}),
    options: params.options.map(({ optionId, name, kind }) => ({
      optionId,
      name,
      kind,
    })),
  };
}
