import type { AgentTraceEvent } from "@/shared/agent-session-trace";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { buildAgentSessionView } from "./agent-session-view";

interface TimelineMessage {
  role: string;
  content: unknown;
}

/** Project persisted ACP events into the shared timeline without inventing model calls or usage. */
export function buildAgentSessionTimeline(events: AgentTraceEvent[]) {
  const turns: AgentTraceEvent[][] = [];
  for (const event of events) {
    if (event.type === "user_message") turns.push([]);
    turns.at(-1)?.push(event);
  }
  const startedAt = turns[0]?.[0]?.at;
  const spans: EvalTraceSpan[] = [];
  const messages: TimelineMessage[] = [];
  const runtimes = new Map<number, { engine: "harness"; harness: string }>();

  turns.forEach((turn, promptIndex) => {
    const first = turn[0];
    if (!first || startedAt === undefined) return;
    // Idle time and later session shutdown do not extend a completed turn.
    const endIndex = turn.findIndex(
      (event) =>
        event.type === "turn_end" ||
        event.type === "error" ||
        (event.type === "state_changed" &&
          (event.state === "stopped" || event.state === "crashed")),
    );
    const active = endIndex < 0 ? turn : turn.slice(0, endIndex + 1);
    const last = active.at(-1) ?? first;
    const startMs = first.at - startedAt;
    const endMs = Math.max(startMs, last.at - startedAt);
    const parentId = `agent-turn-${first.seq}`;
    const messageStartIndex = messages.length;
    const view = buildAgentSessionView(active);
    const ranges = new Map<
      number | string,
      { first: AgentTraceEvent; last: AgentTraceEvent }
    >();
    let itemIndex = 0;
    for (const event of active) {
      while (
        itemIndex + 1 < view.items.length &&
        view.items[itemIndex + 1].id <= event.seq
      )
        itemIndex++;
      const item = view.items[itemIndex];
      const key =
        event.type === "tool_call" || event.type === "tool_call_update"
          ? event.toolCallId
          : (event.type === "agent_thought_chunk" &&
                item?.type === "thought") ||
              (event.type === "plan" && item?.type === "plan")
            ? item.id
            : undefined;
      if (key === undefined) continue;
      const range = ranges.get(key);
      if (range) range.last = event;
      else ranges.set(key, { first: event, last: event });
    }
    const itemMessages = new Map<number, number>();
    for (const item of view.items) {
      itemMessages.set(item.id, messages.length);
      switch (item.type) {
        case "user":
        case "assistant":
          messages.push({ role: item.type, content: item.text });
          break;
        case "thought":
          messages.push({
            role: "assistant",
            content: [{ type: "reasoning", text: item.text }],
          });
          break;
        case "image":
          messages.push({
            role: "assistant",
            content: `${item.images.length} image(s); preview in Chat.`,
          });
          break;
        case "plan":
          messages.push({
            role: "assistant",
            content: item.entries
              .map((entry) => `${entry.status}: ${entry.content}`)
              .join("\n"),
          });
          break;
        case "tool":
          messages.push({
            role: "assistant",
            content: [
              {
                type: "tool-call",
                toolCallId: `${parentId}:${item.toolCallId}`,
                toolName: item.title,
                input: item.input,
              },
            ],
          });
          messages.push({
            role: "tool",
            content: [
              {
                type: "tool-result",
                toolCallId: `${parentId}:${item.toolCallId}`,
                toolName: item.title,
                result: item.output ?? item.text,
                isError: item.status === "failed",
              },
            ],
          });
          break;
      }
    }
    const agent: EvalTraceSpan = {
      id: parentId,
      name: "Codex",
      category: "step",
      promptIndex,
      startMs,
      endMs,
      messageStartIndex,
      messageEndIndex: messages.length - 1,
    };
    if (last.type === "turn_end") agent.finishReason = last.stopReason;
    if (
      last.type === "error" ||
      (last.type === "state_changed" && last.state === "crashed")
    )
      agent.status = "error";
    spans.push(agent);
    runtimes.set(promptIndex, { engine: "harness", harness: "codex" });

    for (const item of view.items) {
      if (
        item.type !== "tool" &&
        item.type !== "thought" &&
        item.type !== "plan"
      )
        continue;
      const range = ranges.get(
        item.type === "tool" ? item.toolCallId : item.id,
      );
      if (!range) continue;
      const { first: firstEvent, last: lastEvent } = range;
      const index = itemMessages.get(item.id);
      const span: EvalTraceSpan = {
        id: `agent-event-${item.id}`,
        parentId,
        promptIndex,
        name:
          item.type === "tool"
            ? item.title
            : item.type === "thought"
              ? "Reasoning"
              : "Plan",
        category: item.type === "tool" ? "tool" : "step",
        startMs: firstEvent.at - startedAt,
        endMs: lastEvent.at - startedAt,
        messageStartIndex: index,
        messageEndIndex:
          index === undefined
            ? undefined
            : index + (item.type === "tool" ? 1 : 0),
      };
      if (item.type === "tool") {
        span.toolCallId = `${parentId}:${item.toolCallId}`;
        span.toolName = item.title;
        // ACP does not identify whether a tool came from MCP or the CLI itself.
        span.toolOrigin = "unknown";
        if (item.status === "failed") span.status = "error";
        else if (item.status === "completed") span.status = "ok";
        else span.endMs = endMs;
      }
      spans.push(span);
    }
    for (const event of active) {
      if (
        event.type !== "error" &&
        event.type !== "permission_request" &&
        event.type !== "permission_resolved"
      )
        continue;
      spans.push({
        id: `agent-event-${event.seq}`,
        parentId,
        promptIndex,
        name:
          event.type === "error"
            ? event.message
            : event.type === "permission_request"
              ? (event.title ?? "Permission requested")
              : "Permission resolved",
        category: event.type === "error" ? "error" : "step",
        startMs: event.at - startedAt,
        endMs: event.at - startedAt,
        status: event.type === "error" ? "error" : undefined,
      });
    }
  });
  return { spans, messages, runtimes, startedAt };
}
