/**
 * The agent under test: one model with the MCP server's tools, run as a tool
 * loop for each user message. Records every tool call it makes; the suite
 * decides which issues a write call touched.
 */
import { generateText, stepCountIs, type ModelMessage, type ToolSet } from "ai";
import { modelFor, outputBudget } from "./llm.js";
import { toolResultValue } from "./mcp-util.js";
import type { ToolCallRecord } from "./types.js";

export function preview(value: unknown, limit = 400): string {
  if (value instanceof Error) return value.message.slice(0, limit);
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "").slice(0, limit);
}

export function isErrorOutput(output: unknown): boolean {
  return Boolean((output as { isError?: unknown } | null)?.isError);
}

export type AgentTurn = {
  text: string;
  toolCalls: ToolCallRecord[];
  responseMessages: ModelMessage[];
  usage: { inputTokens: number; outputTokens: number };
};

export async function runAgentTurn(args: {
  model: string;
  systemPrompt: string;
  writtenKeys: (toolName: string, args: unknown, output: unknown) => string[];
  tools: ToolSet;
  history: ModelMessage[];
  maxSteps: number;
  /** Aborts the model call and its tool loop when the run is stopped. */
  abortSignal?: AbortSignal;
}): Promise<AgentTurn> {
  const startedAt = Date.now();
  const result = await generateText({
    model: modelFor(args.model),
    system: args.systemPrompt,
    messages: args.history,
    tools: args.tools,
    stopWhen: stepCountIs(args.maxSteps),
    maxOutputTokens: outputBudget(2000, args.model),
    abortSignal: args.abortSignal,
  });
  const final = result.text.trim() ? null : await finalAnswer(args, result.response.messages as ModelMessage[]);
  const toolCalls: ToolCallRecord[] = [];
  for (const step of result.steps) {
    const stepMs = Date.now() - startedAt;
    const calls = new Map<string, { name: string; input: unknown }>();
    for (const part of step.content) {
      if (part.type === "tool-call") {
        calls.set(part.toolCallId, { name: part.toolName, input: part.input });
      }
    }
    for (const part of step.content) {
      if (part.type !== "tool-result" && part.type !== "tool-error") continue;
      const call = calls.get(part.toolCallId);
      const name = call?.name ?? part.toolName;
      const input = call?.input ?? part.input;
      const output = part.type === "tool-result" ? part.output : part.error;
      const ok = part.type === "tool-result" && !isErrorOutput(output);
      toolCalls.push({
        name,
        args: input,
        ok,
        ms: stepMs,
        resultPreview: preview(ok ? toolResultValue(output) : output),
        wroteKeys: ok ? args.writtenKeys(name, input, output) : [],
      });
    }
  }
  return {
    text: final?.text ?? result.text,
    toolCalls,
    responseMessages: [...(result.response.messages as ModelMessage[]), ...(final?.messages ?? [])],
    usage: {
      inputTokens: (result.totalUsage?.inputTokens ?? 0) + (final?.inputTokens ?? 0),
      outputTokens: (result.totalUsage?.outputTokens ?? 0) + (final?.outputTokens ?? 0),
    },
  };
}

/**
 * The tool loop ended without a reply, usually because the step budget ran
 * out on a tool call. Ask once more, with tools off, for an answer from what
 * the agent already found, so the user sees a reply instead of silence.
 */
async function finalAnswer(
  args: { model: string; systemPrompt: string; tools: ToolSet; history: ModelMessage[]; abortSignal?: AbortSignal },
  loop: ModelMessage[],
): Promise<{ text: string; messages: ModelMessage[]; inputTokens: number; outputTokens: number }> {
  const result = await generateText({
    model: modelFor(args.model),
    system: `${args.systemPrompt}\n\nYou have used your tool calls for this message. Reply to the user now with what you found.`,
    messages: [...args.history, ...loop],
    tools: args.tools,
    toolChoice: "none",
    maxOutputTokens: outputBudget(2000, args.model),
    abortSignal: args.abortSignal,
  });
  return {
    text: result.text,
    messages: result.response.messages as ModelMessage[],
    inputTokens: result.totalUsage?.inputTokens ?? 0,
    outputTokens: result.totalUsage?.outputTokens ?? 0,
  };
}
