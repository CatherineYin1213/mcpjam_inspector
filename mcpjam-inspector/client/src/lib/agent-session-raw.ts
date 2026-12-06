import type { AgentImage } from "@/shared/agent-session-image";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";

type TextPart = { type: "text" | "reasoning"; text: string };
type ToolCallPart = {
  type: "tool-call";
  toolCallId: string;
  title: string;
  arguments?: unknown;
  images?: AgentImage[];
};
type ToolResultPart = {
  type: "tool-result";
  toolCallId: string;
  status?: string;
  output?: unknown;
  text?: string;
  images?: AgentImage[];
};
type ContentPart =
  | TextPart
  | ToolCallPart
  | ToolResultPart
  | { type: "image"; mimeType: string; data: string }
  | {
      type: "plan";
      entries: Extract<AgentTraceEvent, { type: "plan" }>["entries"];
    }
  | { type: "error"; text: string; code?: string };
interface RawMessage {
  role: "user" | "assistant" | "tool";
  content: string | ContentPart[];
}

/** Conversation evidence, not an exact model request or an ATIF export. */
export function buildAgentSessionRaw(events: AgentTraceEvent[]) {
  const messages: RawMessage[] = [];
  const tools = new Map<
    string,
    { call?: ToolCallPart; result?: ToolResultPart }
  >();
  let assistant: ContentPart[] | undefined;
  let messageId: string | undefined;
  const appendText = (type: TextPart["type"], text: string) => {
    if (!text) return;
    if (!assistant) {
      assistant = [];
      messages.push({ role: "assistant", content: assistant });
    }
    const last = assistant.at(-1);
    if (last?.type === type) last.text += text;
    else assistant.push({ type, text });
  };

  for (const event of events) {
    switch (event.type) {
      case "user_message":
        assistant = undefined;
        messageId = undefined;
        tools.clear();
        messages.push({ role: "user", content: event.text });
        break;
      case "agent_thought_chunk":
        appendText("reasoning", event.text);
        break;
      case "agent_message_chunk":
        if (event.messageId && event.messageId !== messageId)
          assistant = undefined;
        messageId = event.messageId ?? messageId;
        appendText("text", event.text);
        if (event.images?.length) {
          if (!assistant) {
            assistant = [];
            messages.push({ role: "assistant", content: assistant });
          }
          assistant.push(
            ...event.images.map((image) => ({
              type: "image" as const,
              ...image,
            })),
          );
        }
        break;
      case "tool_call": {
        assistant = undefined;
        const tool = tools.get(event.toolCallId) ?? {};
        if (tool.call) {
          tool.call.title = event.title;
          if (event.images !== undefined) tool.call.images = event.images;
          if (event.rawInput !== undefined)
            tool.call.arguments = event.rawInput;
        } else {
          tool.call = {
            type: "tool-call",
            toolCallId: event.toolCallId,
            title: event.title,
            arguments: event.rawInput,
            images: event.images,
          };
          messages.push({ role: "assistant", content: [tool.call] });
        }
        tools.set(event.toolCallId, tool);
        break;
      }
      case "tool_call_update": {
        assistant = undefined;
        const tool = tools.get(event.toolCallId) ?? {};
        if (event.title && tool.call) tool.call.title = event.title;
        const hasResult =
          event.rawOutput !== undefined ||
          event.text !== undefined ||
          event.images?.length ||
          event.status === "completed" ||
          event.status === "failed";
        if (hasResult) {
          if (!tool.result) {
            tool.result = { type: "tool-result", toolCallId: event.toolCallId };
            messages.push({ role: "tool", content: [tool.result] });
          }
          if (event.status !== undefined) tool.result.status = event.status;
          if (event.rawOutput !== undefined)
            tool.result.output = event.rawOutput;
          if (event.text !== undefined) tool.result.text = event.text;
          if (event.images !== undefined) tool.result.images = event.images;
        }
        tools.set(event.toolCallId, tool);
        break;
      }
      case "plan":
        assistant = undefined;
        messages.push({
          role: "assistant",
          content: [{ type: "plan", entries: event.entries }],
        });
        break;
      case "error":
        assistant = undefined;
        messages.push({
          role: "assistant",
          content: [{ type: "error", text: event.message, code: event.code }],
        });
        break;
      case "turn_end":
        assistant = undefined;
        messageId = undefined;
        tools.clear();
        break;
      case "state_changed":
      case "permission_request":
      case "permission_resolved":
        break;
    }
  }
  // ACP session updates do not contain the CLI's system prompt or tool schemas.
  return { system: null, tools: null, messages };
}
