/**
 * Session flow by TNT-LLM (Wan et al., 2024, "TNT-LLM: Text Mining at Scale
 * with Large Language Models"): the four Session-flow columns are taxonomies a
 * model writes from the run's own sessions, not fixed enums.
 *
 * Phase 1 (taxonomy generation): summarize every session per axis, then grow
 * a taxonomy over minibatches of summaries (generate, update per batch,
 * review). Phase 2 (labeling): a model labels a sample of sessions with the
 * final taxonomy, and a lightweight classifier trained on those labels labels
 * the rest.
 *
 * Results live beside the run (`<runs>/flow/<runId>.json`); run files are never
 * edited.
 */

/** The four Session-flow columns. */
export const FLOW_AXES = ["goal", "behavior", "outcome", "sentiment"] as const;
export type FlowAxis = (typeof FLOW_AXES)[number];

/**
 * Closed polarity behind an emergent sentiment theme. Themes are free text, so
 * only this enum can say whether a theme disagrees with the end state.
 */
export const SENTIMENT_TONES = ["positive", "neutral", "negative"] as const;
export type SentimentTone = (typeof SENTIMENT_TONES)[number];

/**
 * What the sentiment reading rests on: an explicit evaluation of the result,
 * courtesy alone (thanks, "great") with no judgement of the answer, or too
 * little to tell.
 */
export const SENTIMENT_BASES = ["explicit", "politeness_only", "insufficient"] as const;
export type SentimentBasis = (typeof SENTIMENT_BASES)[number];

export type FlowCategory = {
  id: string;
  name: string;
  description: string;
  /** Sentiment axis only. */
  tone?: SentimentTone;
};

export type FlowTaxonomy = {
  axis: FlowAxis;
  categories: FlowCategory[];
  /** Category count after each minibatch (generate, updates, review). */
  history: Array<{ step: "generate" | "update" | "review"; batch: number; categories: number }>;
};

/** Phase 1a output: one short summary per axis, plus sentiment evidence. */
export type SessionSummary = {
  sessionId: string;
  goal: string;
  behavior: string;
  outcome: string;
  sentiment: string;
  /** The user's own words the sentiment rests on ("" when there are none). */
  quote: string;
  basis: SentimentBasis;
  tone: SentimentTone;
  /** Set when the summary call failed; the session is still labeled from fallbacks. */
  error?: string;
};

export type LabelSource = "llm" | "classifier" | "fallback";

export type SessionFlowLabels = {
  sessionId: string;
  personaId: string;
  labels: Record<FlowAxis, { categoryId: string; source: LabelSource }>;
  /** End-state verification: true, false, or null when unverified. */
  verified: boolean | null;
  partial: boolean;
  /** Positive tone on a failed end state, or negative tone on a passed one. */
  discordant: boolean;
};

export type FlowSankeyNode = {
  id: string;
  stage: FlowAxis;
  key: string;
  label: string;
  description: string;
  count: number;
  clickable: boolean;
  tone?: SentimentTone;
  passed: number;
  failed: number;
};

export type FlowSankeyLink = {
  source: string;
  target: string;
  count: number;
  discordantCount: number;
};

export type PersonaFlowCard = {
  personaId: string;
  name: string;
  /** One-word state across the persona's sessions, e.g. "Relieved", "Stalled". */
  mood: string;
  tone: SentimentTone;
  moodReason: string;
  sessions: number;
  /** End-state scope: verified sessions and how many passed. */
  verified: number;
  passed: number;
  /** Sentiment scope: every session, by tone and by basis. */
  tones: Record<SentimentTone, number>;
  politenessOnly: number;
  discordant: number;
};

export type FlowReport = {
  runId: string;
  createdAt: number;
  model: string;
  method: {
    name: "TNT-LLM";
    batchSize: number;
    maxCategories: Record<FlowAxis, number>;
    llmLabelLimit: number;
    /** Sessions labeled by the model, by the classifier, and their agreement on a held-out slice. */
    llmLabeled: number;
    classifierLabeled: number;
    classifierAgreement: Partial<Record<FlowAxis, number>>;
    /** Label batches the model failed; their sessions were labeled by the classifier. */
    labelErrors: string[];
  };
  taxonomies: Record<FlowAxis, FlowTaxonomy>;
  summaries: SessionSummary[];
  labels: SessionFlowLabels[];
  sankey: { nodes: FlowSankeyNode[]; links: FlowSankeyLink[]; foldedGoalCount: number };
  personas: PersonaFlowCard[];
  metrics: {
    sessions: number;
    verified: number;
    passed: number;
    positiveOnFailed: number;
    politenessOnlyOnFailed: number;
  };
  usage: { calls: number; inputTokens: number; outputTokens: number };
};

export type FlowJobStatus =
  | { state: "idle" }
  | { state: "running"; phase: string; done: number; total: number; startedAt: number; updatedAt: number }
  | { state: "error"; error: string }
  | { state: "done" };

/** A JSON-returning model call; `askJson` in production, a stub in tests. */
export type AskJson = (args: {
  system: string;
  prompt: string;
  maxOutputTokens?: number;
}) => Promise<{ value: Record<string, unknown>; inputTokens: number; outputTokens: number }>;
