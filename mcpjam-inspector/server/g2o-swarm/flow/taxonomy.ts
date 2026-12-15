/**
 * TNT-LLM phase 1b: grow a taxonomy for one axis over minibatches of session
 * summaries. The first batch generates it, each later batch updates it (the
 * paper's "taxonomy update" step, like one SGD step over the corpus), and a
 * final review pass merges overlaps and checks the categories are mutually
 * exclusive and cover the data.
 */
import { pickEnum } from "./summarize.js";
import {
  SENTIMENT_TONES,
  type AskJson,
  type FlowAxis,
  type FlowCategory,
  type FlowTaxonomy,
} from "./types.js";

/** What each axis's taxonomy should separate (the paper's use-case instruction). */
export const AXIS_INSTRUCTIONS: Record<FlowAxis, string> = {
  goal: "Group user goals by the kind of task the user asked for, so a product team sees what people come to the MCP server to do.",
  behavior:
    "Group how the assistant worked: tool-use patterns, retries, error recovery, clarifying, over- or under-searching. Name the behavior, not the result.",
  outcome:
    "Group what the user actually got at the end, judged against the verified end state: correct, partially correct, confidently wrong, missing, errored, and finer distinctions the data supports.",
  sentiment:
    "Group how the user felt about the result, from their own words. Keep courtesy-only reactions apart from explicit satisfaction, and both apart from frustration or giving up.",
};

export type TaxonomyOptions = {
  batchSize: number;
  maxCategories: number;
  /** Seed for the minibatch shuffle, so a rerun on the same summaries is repeatable. */
  seed?: number;
};

/** Deterministic Fisher-Yates (mulberry32). */
export function shuffled<T>(items: T[], seed: number): T[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "category"
  );
}

function schema(axis: FlowAxis, max: number): string {
  const tone = axis === "sentiment" ? `,"tone":"${SENTIMENT_TONES.join("|")}"` : "";
  return [
    `Return only JSON: {"categories":[{"name":string,"description":string${tone}}]}.`,
    `At most ${max} categories. name: 2 to 4 words, Title Case, specific (e.g. "Confident Wrong Answer", not "Other").`,
    "description: one sentence under 25 words saying which sessions belong. Categories must not overlap.",
  ].join("\n");
}

function numbered(texts: string[]): string {
  return texts.map((t, i) => `${i + 1}. ${t}`).join("\n");
}

function listTaxonomy(categories: FlowCategory[]): string {
  return categories
    .map((c) => `- ${c.name}${c.tone ? ` [${c.tone}]` : ""}: ${c.description}`)
    .join("\n");
}

export function parseCategories(axis: FlowAxis, value: Record<string, unknown>, max: number): FlowCategory[] {
  const raw = Array.isArray(value.categories) ? value.categories : [];
  const seen = new Set<string>();
  const out: FlowCategory[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!name) continue;
    let id = slug(name);
    for (let n = 2; seen.has(id); n++) id = `${slug(name)}_${n}`;
    seen.add(id);
    out.push({
      id,
      name,
      description: typeof entry.description === "string" ? entry.description.trim() : "",
      ...(axis === "sentiment" ? { tone: pickEnum(entry.tone, SENTIMENT_TONES, "neutral") } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

export async function generateTaxonomy(
  ask: AskJson,
  axis: FlowAxis,
  summaries: string[],
  options: TaxonomyOptions,
  onCall?: (usage: { inputTokens: number; outputTokens: number }) => void,
): Promise<FlowTaxonomy> {
  const order = shuffled(summaries, options.seed ?? 17);
  const batches: string[][] = [];
  for (let i = 0; i < order.length; i += options.batchSize) {
    batches.push(order.slice(i, i + options.batchSize));
  }
  const history: FlowTaxonomy["history"] = [];
  let categories: FlowCategory[] = [];
  const intro = `You build a taxonomy of ${axis} for sessions of simulated users with an AI assistant.\n${AXIS_INSTRUCTIONS[axis]}`;

  const call = async (system: string, prompt: string) => {
    const out = await ask({ system, prompt, maxOutputTokens: 1500 });
    onCall?.(out);
    return parseCategories(axis, out.value, options.maxCategories);
  };

  for (const [index, batch] of batches.entries()) {
    if (index === 0) {
      categories = await call(
        `${intro}\n${schema(axis, options.maxCategories)}`,
        `<summaries>\n${numbered(batch)}\n</summaries>\nWrite the initial taxonomy.`,
      );
      history.push({ step: "generate", batch: 0, categories: categories.length });
      continue;
    }
    const updated = await call(
      [
        intro,
        "You are given the current taxonomy and a new batch of summaries.",
        "Check how well each summary fits. Then revise the taxonomy: rename unclear categories, split ones that mix different things, merge near-duplicates, and add a category only for a recurring pattern no category covers. Keep categories that still fit.",
        schema(axis, options.maxCategories),
      ].join("\n"),
      `<taxonomy>\n${listTaxonomy(categories)}\n</taxonomy>\n<summaries>\n${numbered(batch)}\n</summaries>\nReturn the full revised taxonomy.`,
    );
    if (updated.length) categories = updated;
    history.push({ step: "update", batch: index, categories: categories.length });
  }

  if (batches.length > 1 && categories.length) {
    const sample = shuffled(summaries, (options.seed ?? 17) + 1).slice(0, options.batchSize);
    const reviewed = await call(
      [
        intro,
        "Review this final taxonomy. Merge overlapping categories, drop ones that match nothing in the sample unless they name a distinct pattern seen before, and make names and descriptions precise. Do not add new categories unless the sample shows a pattern nothing covers.",
        schema(axis, options.maxCategories),
      ].join("\n"),
      `<taxonomy>\n${listTaxonomy(categories)}\n</taxonomy>\n<sample>\n${numbered(sample)}\n</sample>`,
    );
    if (reviewed.length) categories = reviewed;
    history.push({ step: "review", batch: batches.length, categories: categories.length });
  }
  return { axis, categories, history };
}
