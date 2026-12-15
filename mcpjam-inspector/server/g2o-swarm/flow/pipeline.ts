/**
 * Runs TNT-LLM over one saved run and builds the Session-flow Sankey and the
 * persona sentiment cards from the result.
 */
import type { RunRecord, SessionRecord } from "../types.js";
import { heldOutAgreement, TextClassifier } from "./classifier.js";
import { labelBatch } from "./label.js";
import { pickEnum, summarizeSession } from "./summarize.js";
import { generateTaxonomy } from "./taxonomy.js";
import {
  FLOW_AXES,
  SENTIMENT_TONES,
  type AskJson,
  type FlowAxis,
  type FlowReport,
  type FlowSankeyLink,
  type FlowSankeyNode,
  type FlowTaxonomy,
  type LabelSource,
  type PersonaFlowCard,
  type SentimentTone,
  type SessionFlowLabels,
  type SessionSummary,
} from "./types.js";

export type FlowOptions = {
  model: string;
  product: string;
  batchSize?: number;
  maxCategories?: Partial<Record<FlowAxis, number>>;
  /** Sessions the model labels; the classifier labels the rest. */
  llmLabelLimit?: number;
  concurrency?: number;
  seed?: number;
};

export type FlowProgress = (phase: string, done: number, total: number) => void;

const DEFAULT_MAX: Record<FlowAxis, number> = { goal: 10, behavior: 8, outcome: 8, sentiment: 8 };
const LABEL_BATCH = 10;
export const UNLABELED = "__unlabeled__";

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** The text an axis is taxonomized and labeled on. */
export function axisText(summary: SessionSummary, axis: FlowAxis): string {
  if (axis === "sentiment") {
    const quote = summary.quote ? ` Quote: "${summary.quote}".` : "";
    return `${summary.sentiment}${quote} (basis: ${summary.basis.replace("_", " ")})`;
  }
  return summary[axis];
}

export function isDiscordant(tone: SentimentTone, verified: boolean | null): boolean {
  return (tone === "positive" && verified === false) || (tone === "negative" && verified === true);
}

function isPartial(session: SessionRecord): boolean {
  const v = session.verification;
  return !!v && !v.pass && (v.missingOrWrong.length === 0 || session.signals?.outcome === "partial");
}

export function buildFlowSankey(
  taxonomies: Record<FlowAxis, FlowTaxonomy>,
  labels: SessionFlowLabels[],
): FlowReport["sankey"] {
  const nodes = new Map<string, FlowSankeyNode>();
  const links = new Map<string, FlowSankeyLink>();
  for (const row of labels) {
    const ids = FLOW_AXES.map((axis) => {
      const key = row.labels[axis].categoryId;
      const id = `${axis}:${key}`;
      let node = nodes.get(id);
      if (!node) {
        const category = taxonomies[axis].categories.find((c) => c.id === key);
        node = {
          id,
          stage: axis,
          key,
          label: category?.name ?? "Not analyzed",
          description: category?.description ?? "",
          count: 0,
          clickable: !!category,
          ...(category?.tone ? { tone: category.tone } : {}),
          passed: 0,
          failed: 0,
        };
        nodes.set(id, node);
      }
      node.count += 1;
      if (row.verified === true) node.passed += 1;
      if (row.verified === false) node.failed += 1;
      return id;
    });
    for (let i = 0; i < ids.length - 1; i++) {
      const id = `${ids[i]}->${ids[i + 1]}`;
      const link = links.get(id) ?? { source: ids[i], target: ids[i + 1], count: 0, discordantCount: 0 };
      link.count += 1;
      // Only the outcome -> sentiment pair can disagree: there the end state
      // meets the user's tone.
      if (FLOW_AXES[i] === "outcome" && row.discordant) link.discordantCount += 1;
      links.set(id, link);
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()], foldedGoalCount: 0 };
}

const MOOD_SYSTEM = [
  "You name how one simulated-user persona felt across its sessions with an AI assistant.",
  'Return only JSON: {"mood":string,"tone":"positive|neutral|negative","reason":string}.',
  'mood: ONE word, an emotional or progress state such as "Relieved", "Stalled", "Satisfied", "Impatient", "Uncertain".',
  "reason: one sentence under 25 words. Weigh courtesy-only reactions as neutral.",
].join("\n");

async function personaCards(
  ask: AskJson,
  sessions: SessionRecord[],
  summaries: Map<string, SessionSummary>,
  labels: SessionFlowLabels[],
  count: (usage: { inputTokens: number; outputTokens: number }) => void,
): Promise<PersonaFlowCard[]> {
  const byPersona = new Map<string, SessionRecord[]>();
  for (const s of sessions) byPersona.set(s.persona.id, [...(byPersona.get(s.persona.id) ?? []), s]);
  return Promise.all(
    [...byPersona.values()].map(async (list) => {
      const tones: Record<SentimentTone, number> = { positive: 0, neutral: 0, negative: 0 };
      let politenessOnly = 0;
      for (const s of list) {
        const summary = summaries.get(s.id);
        if (!summary) continue;
        tones[summary.tone] += 1;
        if (summary.basis === "politeness_only") politenessOnly += 1;
      }
      const verified = list.filter((s) => s.verification);
      const passed = verified.filter((s) => s.verification?.pass).length;
      const discordant = labels.filter((l) => l.personaId === list[0].persona.id && l.discordant).length;
      const majority = SENTIMENT_TONES.reduce((a, b) => (tones[b] > tones[a] ? b : a));
      let mood = { positive: "Content", neutral: "Indifferent", negative: "Frustrated" }[majority];
      let tone: SentimentTone = majority;
      let moodReason = "Majority tone of the persona's sessions (no model reading).";
      try {
        const out = await ask({
          system: MOOD_SYSTEM,
          prompt: [
            `Persona: ${list[0].persona.name} (${list[0].persona.style})`,
            ...list.map((s) => {
              const summary = summaries.get(s.id);
              return `- ${summary?.sentiment ?? "no summary"}${summary?.quote ? ` "${summary.quote}"` : ""}`;
            }),
          ].join("\n"),
          maxOutputTokens: 200,
        });
        count(out);
        if (typeof out.value.mood === "string" && out.value.mood.trim()) {
          mood = out.value.mood.trim().split(/\s+/)[0].replace(/[^A-Za-z-]/g, "");
          tone = pickEnum(out.value.tone, SENTIMENT_TONES, majority);
          moodReason = typeof out.value.reason === "string" ? out.value.reason.trim() : "";
        }
      } catch (error) {
        moodReason = `Majority tone of the persona's sessions (mood call failed: ${error instanceof Error ? error.message : String(error)}).`;
      }
      return {
        personaId: list[0].persona.id,
        name: list[0].persona.name,
        mood,
        tone,
        moodReason,
        sessions: list.length,
        verified: verified.length,
        passed,
        tones,
        politenessOnly,
        discordant,
      };
    }),
  );
}

export async function runFlowAnalysis(
  run: RunRecord,
  ask: AskJson,
  options: FlowOptions,
  progress: FlowProgress = () => {},
): Promise<FlowReport> {
  const sessions = run.sessions.filter((s) => s.status === "done" && s.messages.length > 0);
  if (!sessions.length) throw new Error("This run has no finished sessions to analyze.");
  const batchSize = options.batchSize ?? 20;
  const maxCategories = { ...DEFAULT_MAX, ...options.maxCategories };
  const llmLabelLimit = options.llmLabelLimit ?? 200;
  const concurrency = options.concurrency ?? 4;
  const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const count = (u: { inputTokens: number; outputTokens: number }) => {
    usage.calls += 1;
    usage.inputTokens += u.inputTokens;
    usage.outputTokens += u.outputTokens;
  };

  // Phase 1a: summaries.
  let done = 0;
  progress("Summarizing sessions", 0, sessions.length);
  const summaryList = await mapLimit(sessions, concurrency, async (session) => {
    const out = await summarizeSession(ask, session, options.product);
    usage.calls += out.calls;
    usage.inputTokens += out.inputTokens;
    usage.outputTokens += out.outputTokens;
    progress("Summarizing sessions", ++done, sessions.length);
    return out.summary;
  });
  const summaries = new Map(summaryList.map((s) => [s.sessionId, s]));

  // Phase 1b: one taxonomy per axis, over minibatches.
  const taxonomies = {} as Record<FlowAxis, FlowTaxonomy>;
  for (const [i, axis] of FLOW_AXES.entries()) {
    progress(`Building ${axis} taxonomy`, i, FLOW_AXES.length);
    taxonomies[axis] = await generateTaxonomy(
      ask,
      axis,
      summaryList.map((s) => axisText(s, axis)),
      { batchSize, maxCategories: maxCategories[axis], seed: (options.seed ?? 17) + i },
      count,
    );
  }

  // Phase 2a: the model labels a sample; 2b: a classifier labels the rest.
  const sampled = summaryList.slice(0, llmLabelLimit);
  const rest = summaryList.slice(llmLabelLimit);
  const assigned = new Map<string, Record<FlowAxis, { categoryId: string; source: LabelSource }>>();
  for (const s of summaryList) {
    assigned.set(s.sessionId, Object.fromEntries(
      FLOW_AXES.map((axis) => [axis, { categoryId: UNLABELED, source: "fallback" as LabelSource }]),
    ) as Record<FlowAxis, { categoryId: string; source: LabelSource }>);
  }
  const classifierAgreement: Partial<Record<FlowAxis, number>> = {};
  const labelErrors: string[] = [];
  for (const axis of FLOW_AXES) {
    const categories = taxonomies[axis].categories;
    if (!categories.length) continue;
    const batches: SessionSummary[][] = [];
    for (let i = 0; i < sampled.length; i += LABEL_BATCH) batches.push(sampled.slice(i, i + LABEL_BATCH));
    let labeledBatches = 0;
    progress(`Labeling ${axis}`, 0, batches.length);
    await mapLimit(batches, concurrency, async (batch) => {
      try {
        const out = await labelBatch(ask, axis, categories, batch.map((s) => axisText(s, axis)));
        count(out);
        out.labels.forEach((id, i) => {
          if (id) assigned.get(batch[i].sessionId)![axis] = { categoryId: id, source: "llm" };
        });
      } catch (error) {
        // The batch's sessions stay unlabeled and go to the classifier below;
        // the failure is reported with the method so it is never silent.
        labelErrors.push(`${axis}: ${error instanceof Error ? error.message : String(error)}`);
      }
      progress(`Labeling ${axis}`, ++labeledBatches, batches.length);
    });
    const trained = summaryList.filter((s) => assigned.get(s.sessionId)![axis].source === "llm");
    const texts = trained.map((s) => axisText(s, axis));
    const ys = trained.map((s) => assigned.get(s.sessionId)![axis].categoryId);
    const agreement = heldOutAgreement(texts, ys);
    if (agreement !== null) classifierAgreement[axis] = agreement;
    const todo = [...rest, ...sampled].filter((s) => assigned.get(s.sessionId)![axis].source !== "llm");
    if (!todo.length || !trained.length) continue;
    const classes = new Set(ys);
    const model = classes.size > 1 ? new TextClassifier().fit(texts, ys) : null;
    for (const s of todo) {
      assigned.get(s.sessionId)![axis] = {
        categoryId: model ? model.predict(axisText(s, axis)) : ys[0],
        source: "classifier",
      };
    }
  }

  const tones = new Map<string, SentimentTone>();
  const labels: SessionFlowLabels[] = sessions.map((session) => {
    const summary = summaries.get(session.id)!;
    const sentimentCategory = taxonomies.sentiment.categories.find(
      (c) => c.id === assigned.get(session.id)!.sentiment.categoryId,
    );
    // The session's own reading decides discordance; the theme's tone is a fallback.
    const tone = summary.error ? (sentimentCategory?.tone ?? "neutral") : summary.tone;
    tones.set(session.id, tone);
    const verified = session.verification ? session.verification.pass : null;
    return {
      sessionId: session.id,
      personaId: session.persona.id,
      labels: assigned.get(session.id)!,
      verified,
      partial: isPartial(session),
      discordant: isDiscordant(tone, verified),
    };
  });

  progress("Writing persona cards", 0, 1);
  const personas = await personaCards(ask, sessions, summaries, labels, count);
  progress("Writing persona cards", 1, 1);

  const verifiedRows = labels.filter((l) => l.verified !== null);
  const failedIds = new Set(labels.filter((l) => l.verified === false).map((l) => l.sessionId));
  return {
    runId: run.id,
    createdAt: Date.now(),
    model: options.model,
    method: {
      name: "TNT-LLM",
      batchSize,
      maxCategories,
      llmLabelLimit,
      llmLabeled: sampled.length,
      classifierLabeled: summaryList.filter((s) =>
        FLOW_AXES.some((axis) => assigned.get(s.sessionId)![axis].source === "classifier"),
      ).length,
      classifierAgreement,
      labelErrors,
    },
    taxonomies,
    summaries: summaryList,
    labels,
    sankey: buildFlowSankey(taxonomies, labels),
    personas,
    metrics: {
      sessions: labels.length,
      verified: verifiedRows.length,
      passed: verifiedRows.filter((l) => l.verified).length,
      positiveOnFailed: labels.filter((l) => l.verified === false && tones.get(l.sessionId) === "positive").length,
      politenessOnlyOnFailed: summaryList.filter((s) => failedIds.has(s.sessionId) && s.basis === "politeness_only").length,
    },
    usage,
  };
}
