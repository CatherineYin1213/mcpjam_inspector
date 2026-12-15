/**
 * TNT-LLM phase 1a: one short summary per session and axis. Two calls, so the
 * sentiment reading never sees the end-state verification (no halo from a
 * "passed" or "failed" verdict), while the outcome summary does.
 */
import type { SessionRecord } from "../types.js";
import {
  SENTIMENT_BASES,
  SENTIMENT_TONES,
  type AskJson,
  type SentimentBasis,
  type SentimentTone,
  type SessionSummary,
} from "./types.js";

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)} [... ${text.length - max} more characters]` : text;

export function transcript(session: SessionRecord, perMessage = 1500): string {
  return session.messages
    .map((m, i) => `[${i}] ${m.role.toUpperCase()}: ${clip(m.text, perMessage)}`)
    .join("\n\n");
}

export function toolTrace(session: SessionRecord): string {
  if (!session.toolCalls.length) return "(no tool calls)";
  return session.toolCalls
    .map(
      (c, i) =>
        `${i + 1}. ${c.name}(${clip(JSON.stringify(c.args ?? {}), 200)}) -> ${c.ok ? "ok" : "ERROR"}: ${clip(c.resultPreview, 200)}`,
    )
    .join("\n");
}

function verificationText(session: SessionRecord): string {
  const v = session.verification;
  if (!v) return "Not verified.";
  if (v.pass) return "PASSED: the end state matches the benchmark's expected outcome.";
  return `FAILED: ${v.missingOrWrong.join("; ") || "the end state does not match"}.`;
}

const INTERACTION_SYSTEM = [
  "You summarize one recorded session in which a simulated user asked an AI assistant to do a task with MCP tools.",
  "Write three summaries, each ONE sentence under 25 words, generic enough that similar sessions read alike:",
  "- goal: what the user wanted, as a kind of task (no names, ids, or exact numbers).",
  "- behavior: how the assistant went about it (tool use pattern, retries, errors, clarifications, reasoning style).",
  "- outcome: what the user actually ended up with, using the verification result as ground truth (e.g. a wrong final answer presented confidently, a partial list, a correct answer).",
  'Return only JSON: {"goal":string,"behavior":string,"outcome":string}.',
].join("\n");

const SENTIMENT_SYSTEM = [
  "You read one recorded chat between a simulated user and an AI assistant and describe the USER's sentiment.",
  "The user cannot see whether the answer is right; judge only what the user's own messages express.",
  "Discount courtesy: thanks or 'great' that comes from the persona's writing style, with no judgement of the result, is politeness, not satisfaction.",
  "Return only JSON with:",
  '- "sentiment": ONE sentence under 25 words describing the user\'s feeling and why (e.g. "accepts the answer without checking it", "frustrated by repeated clarifying questions").',
  '- "quote": the user\'s exact words (at most 20 words) the reading rests on, or "" if none.',
  `- "basis": one of ${SENTIMENT_BASES.join(", ")}. explicit = the user evaluates the result; politeness_only = only courtesy; insufficient = too little to tell.`,
  `- "tone": one of ${SENTIMENT_TONES.join(", ")}.`,
].join("\n");

function str(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export async function summarizeSession(
  ask: AskJson,
  session: SessionRecord,
  product: string,
): Promise<{ summary: SessionSummary; inputTokens: number; outputTokens: number; calls: number }> {
  let inputTokens = 0;
  let outputTokens = 0;
  const errors: string[] = [];
  let interaction: Record<string, unknown> = {};
  let feeling: Record<string, unknown> = {};
  try {
    const out = await ask({
      system: INTERACTION_SYSTEM,
      prompt: [
        `Product: ${product}`,
        `<conversation>\n${transcript(session)}\n</conversation>`,
        `<tool_calls>\n${toolTrace(session)}\n</tool_calls>`,
        `<verification>\n${verificationText(session)}\n</verification>`,
      ].join("\n\n"),
      maxOutputTokens: 400,
    });
    interaction = out.value;
    inputTokens += out.inputTokens;
    outputTokens += out.outputTokens;
  } catch (error) {
    errors.push(`interaction: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const out = await ask({
      system: SENTIMENT_SYSTEM,
      prompt: [
        `Persona writing style: ${session.persona.style}`,
        `<conversation>\n${transcript(session)}\n</conversation>`,
      ].join("\n\n"),
      maxOutputTokens: 300,
    });
    feeling = out.value;
    inputTokens += out.inputTokens;
    outputTokens += out.outputTokens;
  } catch (error) {
    errors.push(`sentiment: ${error instanceof Error ? error.message : String(error)}`);
  }
  const basis: SentimentBasis = pickEnum(feeling.basis, SENTIMENT_BASES, "insufficient");
  const tone: SentimentTone = pickEnum(feeling.tone, SENTIMENT_TONES, "neutral");
  return {
    summary: {
      sessionId: session.id,
      goal: str(interaction.goal, session.signals?.goal ?? session.templateId),
      behavior: str(interaction.behavior, session.signals?.primaryBehavior ?? "no summary"),
      outcome: str(interaction.outcome, session.signals?.outcome ?? "no summary"),
      sentiment: str(feeling.sentiment, "no summary"),
      quote: typeof feeling.quote === "string" ? feeling.quote.trim() : "",
      basis,
      tone,
      ...(errors.length ? { error: errors.join("; ") } : {}),
    },
    inputTokens,
    outputTokens,
    calls: 2,
  };
}
