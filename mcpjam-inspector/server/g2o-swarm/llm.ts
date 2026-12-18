/**
 * Model access for the G2O swarm, using either the developer's own API key or
 * the local Antigravity CLI (`agy`) with zero API keys:
 * - `G2O_SWARM_BASE_URL` + `G2O_SWARM_API_KEY`: any OpenAI-compatible endpoint
 *   (DeepSeek, OpenRouter, a gateway, ...), with `G2O_SWARM_MODEL` naming its model.
 * - `GEMINI_API_KEY` (or `GOOGLE_GENERATIVE_AI_API_KEY`): Google Gemini directly.
 * - `ANTHROPIC_API_KEY`: Anthropic directly.
 * - otherwise local `agy` CLI (pure local Antigravity × Gemini mode, no API key needed).
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { CLAUDE_CODE_PREFIX, claudeCompletion } from "./claude-cli.js";
import { CODEX_CLI_PREFIX, codexCompletion } from "./codex-cli.js";
import {
  ANTIGRAVITY_AUX_DEFAULT_MODEL,
  ANTIGRAVITY_CLI_PREFIX,
  resolveAntigravityCli,
  runAntigravityPrompt,
} from "./antigravity-local.js";

function compatibleEndpoint(): { baseURL: string; apiKey: string } | null {
  const baseURL = process.env.G2O_SWARM_BASE_URL?.trim();
  const apiKey = process.env.G2O_SWARM_API_KEY?.trim();
  return baseURL && apiKey ? { baseURL, apiKey } : null;
}

function geminiApiKey(): string | null {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    null
  );
}

function isGeminiModelId(id: string): boolean {
  const normalized = id.trim().toLowerCase();
  return normalized.startsWith("gemini-") || normalized.startsWith("google/");
}

export function hasApiModelKey(): boolean {
  return Boolean(
    compatibleEndpoint() ||
      process.env.ANTHROPIC_API_KEY?.trim() ||
      geminiApiKey(),
  );
}

/** True when no API key is configured and local `agy` CLI handles auxiliary LLM calls. */
export function isLocalAntigravityLlmMode(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (
    (env.G2O_SWARM_BASE_URL?.trim() && env.G2O_SWARM_API_KEY?.trim()) ||
    env.ANTHROPIC_API_KEY?.trim() ||
    env.GEMINI_API_KEY?.trim() ||
    env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  ) {
    return false;
  }
  return resolveAntigravityCli(env) !== null;
}

export const DEFAULT_MODEL =
  process.env.G2O_SWARM_MODEL?.trim() ||
  (isLocalAntigravityLlmMode()
    ? ANTIGRAVITY_AUX_DEFAULT_MODEL
    : !process.env.G2O_SWARM_BASE_URL?.trim() &&
        !process.env.ANTHROPIC_API_KEY?.trim() &&
        geminiApiKey()
      ? "gemini-2.5-flash"
      : "claude-haiku-5-5");

/** Why the swarm cannot call a model, or null when it can. */
export function modelSetupProblem(): string | null {
  if (process.env.G2O_SWARM_BASE_URL?.trim() && !process.env.G2O_SWARM_API_KEY?.trim()) {
    return (
      "G2O_SWARM_BASE_URL is set but G2O_SWARM_API_KEY is not. Add the key to ~/.mcpjam/g2o.env " +
      "(or rerun scripts/bootstrap-local.sh), then restart the inspector."
    );
  }
  if (hasApiModelKey() || isLocalAntigravityLlmMode()) {
    return null;
  }
  return (
    "No model is set up for the simulated user and the judge. Run scripts/bootstrap-local.sh and choose " +
    "one, or add ANTHROPIC_API_KEY, GEMINI_API_KEY, or G2O_SWARM_BASE_URL with G2O_SWARM_API_KEY to " +
    "~/.mcpjam/g2o.env, then restart the inspector. To run without an API key, install the Antigravity CLI (agy)."
  );
}

/**
 * Output budget for a call. Reasoning models behind OpenAI-compatible
 * endpoints or Gemini thinking models spend output tokens on hidden reasoning,
 * so small budgets leave no room for the reply.
 */
export function outputBudget(tokens: number, model?: string): number {
  if (model && routesToAnthropic(model)) return tokens;
  const usingGeminiOnly =
    !compatibleEndpoint() &&
    !process.env.ANTHROPIC_API_KEY?.trim() &&
    Boolean(geminiApiKey());
  return compatibleEndpoint() || usingGeminiOnly ? Math.max(tokens, 8192) : tokens;
}

/** Claude model ids go to Anthropic whenever its key is set, even beside a compatible endpoint. */
export function routesToAnthropic(id: string): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim()) && /^(anthropic\/)?claude-/i.test(id.trim());
}

export function modelFor(id: string) {
  if (id.startsWith(CLAUDE_CODE_PREFIX)) {
    throw new Error("A claude-code/ model can play the simulated user, not the agent or the judge.");
  }
  if (id.startsWith(ANTIGRAVITY_CLI_PREFIX)) {
    throw new Error("An antigravity/ model can play the simulated user, not the direct API agent or judge.");
  }
  if (routesToAnthropic(id)) {
    return createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY!.trim() })(id.trim().replace(/^anthropic\//i, ""));
  }
  const endpoint = compatibleEndpoint();
  if (endpoint) return createOpenAI(endpoint).chat(id);
  const geminiKey = geminiApiKey();
  if (geminiKey && isGeminiModelId(id)) {
    return createGoogleGenerativeAI({ apiKey: geminiKey })(
      id.replace(/^google\//i, ""),
    );
  }
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey) return createAnthropic({ apiKey: anthropicKey })(id);
  if (geminiKey) {
    return createGoogleGenerativeAI({ apiKey: geminiKey })(
      id.replace(/^google\//i, ""),
    );
  }
  if (isLocalAntigravityLlmMode()) {
    throw new Error(
      "Direct API harness requires ANTHROPIC_API_KEY, GEMINI_API_KEY, or G2O_SWARM_BASE_URL + G2O_SWARM_API_KEY. Choose Antigravity (agy acp) to run locally without an API key.",
    );
  }
  throw new Error(modelSetupProblem() ?? "No model key is set.");
}

/**
 * Text generation for auxiliary G2O calls (persona, judge, classifier, summary, flow).
 * Uses the configured API provider when present, or falls back to local `agy` CLI
 * with zero API keys.
 */
export async function generateAuxiliaryText(args: {
  model: string;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
}): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  if (args.model.startsWith(CLAUDE_CODE_PREFIX)) {
    const result = await claudeCompletion({
      model: args.model.slice(CLAUDE_CODE_PREFIX.length),
      system: args.system,
      prompt: args.prompt,
    });
    return { text: result.text, ...result.usage };
  }
  if (args.model.startsWith(CODEX_CLI_PREFIX)) {
    return codexCompletion({
      model: args.model,
      system: args.system,
      prompt: args.prompt,
    });
  }
  if (args.model.startsWith(ANTIGRAVITY_CLI_PREFIX)) {
    const model = args.model.slice(ANTIGRAVITY_CLI_PREFIX.length).trim();
    if (!model) throw new Error("Antigravity CLI model id is empty.");
    return runAntigravityPrompt({
      model,
      system: args.system,
      prompt: args.prompt,
      effort: "low",
    });
  }
  if (!hasApiModelKey() && isLocalAntigravityLlmMode()) {
    return runAntigravityPrompt({
      model: args.model || ANTIGRAVITY_AUX_DEFAULT_MODEL,
      system: args.system,
      prompt: args.prompt,
      effort: "low",
    });
  }
  const result = await generateText({
    model: modelFor(args.model),
    system: args.system,
    prompt: args.prompt,
    maxOutputTokens: outputBudget(args.maxOutputTokens ?? 800, args.model),
  });
  return {
    text: result.text,
    inputTokens: result.totalUsage?.inputTokens ?? 0,
    outputTokens: result.totalUsage?.outputTokens ?? 0,
  };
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
    const result = await generateAuxiliaryText({
      model: args.model,
      system: args.system,
      prompt:
        attempt === 0
          ? args.prompt
          : `${args.prompt}\n\nReturn only the JSON object, nothing else.`,
      maxOutputTokens: args.maxOutputTokens ?? 800,
    });
    inputTokens += result.inputTokens;
    outputTokens += result.outputTokens;
    const value = parseJsonObject(result.text);
    if (value) return { value, inputTokens, outputTokens };
  }
  throw new Error("The model did not return valid JSON.");
}
