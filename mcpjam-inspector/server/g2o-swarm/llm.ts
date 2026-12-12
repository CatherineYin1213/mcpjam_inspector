/**
 * Model access for the G2O swarm, using the developer's own key from the
 * environment that starts the inspector:
 * - `G2O_SWARM_BASE_URL` + `G2O_SWARM_API_KEY`: any OpenAI-compatible endpoint
 *   (DeepSeek, OpenRouter, a gateway, ...), with `G2O_SWARM_MODEL` naming its model.
 * - otherwise `ANTHROPIC_API_KEY`: Anthropic directly.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";

function compatibleEndpoint(): { baseURL: string; apiKey: string } | null {
  const baseURL = process.env.G2O_SWARM_BASE_URL?.trim();
  const apiKey = process.env.G2O_SWARM_API_KEY?.trim();
  return baseURL && apiKey ? { baseURL, apiKey } : null;
}

export const DEFAULT_MODEL =
  process.env.G2O_SWARM_MODEL?.trim() || "claude-haiku-5-5";

/** Why the swarm cannot call a model, or null when it can. */
export function modelSetupProblem(): string | null {
  if (process.env.G2O_SWARM_BASE_URL?.trim() && !process.env.G2O_SWARM_API_KEY?.trim()) {
    return "G2O_SWARM_BASE_URL is set; also set G2O_SWARM_API_KEY.";
  }
  if (compatibleEndpoint() || process.env.ANTHROPIC_API_KEY?.trim()) return null;
  return "Set ANTHROPIC_API_KEY, or G2O_SWARM_BASE_URL + G2O_SWARM_API_KEY, in the environment that starts the inspector.";
}

/**
 * Output budget for a call. Reasoning models behind OpenAI-compatible
 * endpoints spend output tokens on hidden reasoning, so small budgets leave
 * no room for the reply.
 */
export function outputBudget(tokens: number): number {
  return compatibleEndpoint() ? Math.max(tokens, 8192) : tokens;
}

export function modelFor(id: string) {
  const endpoint = compatibleEndpoint();
  if (endpoint) return createOpenAI(endpoint).chat(id);
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error(modelSetupProblem() ?? "No model key is set.");
  return createAnthropic({ apiKey })(id);
}

/** First JSON object in a model reply; tolerates code fences and prose. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** One JSON-returning call, retried once when the reply does not parse. */
export async function askJson(args: {
  model: string;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
}): Promise<{ value: Record<string, unknown>; inputTokens: number; outputTokens: number }> {
  let inputTokens = 0;
  let outputTokens = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await generateText({
      model: modelFor(args.model),
      system: args.system,
      prompt:
        attempt === 0
          ? args.prompt
          : `${args.prompt}\n\nReturn only the JSON object, nothing else.`,
      maxOutputTokens: outputBudget(args.maxOutputTokens ?? 800),
    });
    inputTokens += result.totalUsage?.inputTokens ?? 0;
    outputTokens += result.totalUsage?.outputTokens ?? 0;
    const value = parseJsonObject(result.text);
    if (value) return { value, inputTokens, outputTokens };
  }
  throw new Error("The model did not return valid JSON.");
}
