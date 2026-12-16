/**
 * TNT-LLM phase 2a: a model assigns each sampled session one category per
 * axis from the final taxonomy, several sessions per call.
 */
import { slug } from "./taxonomy.js";
import type { AskJson, FlowAxis, FlowCategory } from "./types.js";

export function matchCategory(answer: unknown, categories: FlowCategory[]): string | null {
  if (typeof answer !== "string" || !answer.trim()) return null;
  const wanted = slug(answer);
  const exact = categories.find((c) => c.id === wanted || slug(c.name) === wanted);
  if (exact) return exact.id;
  const loose = categories.find((c) => wanted.includes(slug(c.name)) || slug(c.name).includes(wanted));
  return loose?.id ?? null;
}

export async function labelBatch(
  ask: AskJson,
  axis: FlowAxis,
  categories: FlowCategory[],
  texts: string[],
): Promise<{ labels: Array<string | null>; inputTokens: number; outputTokens: number }> {
  const out = await ask({
    system: [
      `Assign each ${axis} summary to exactly one category of the taxonomy below. Use the category name exactly as written.`,
      "<taxonomy>",
      ...categories.map((c) => `- ${c.name}: ${c.description}`),
      "</taxonomy>",
      'Return only JSON: {"labels":[{"i":number,"category":string}]} with one entry per summary.',
    ].join("\n"),
    prompt: texts.map((t, i) => `${i + 1}. ${t}`).join("\n"),
    // About 50 tokens per entry on current tokenizers; leave room so a batch is never cut off.
    maxOutputTokens: 200 + texts.length * 100,
  });
  const labels: Array<string | null> = texts.map(() => null);
  const rows = Array.isArray(out.value.labels) ? out.value.labels : [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const entry = row as Record<string, unknown>;
    const i = Number(entry.i) - 1;
    if (Number.isInteger(i) && i >= 0 && i < texts.length) labels[i] = matchCategory(entry.category, categories);
  }
  return { labels, inputTokens: out.inputTokens, outputTokens: out.outputTokens };
}
