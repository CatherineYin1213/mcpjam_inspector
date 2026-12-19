/**
 * Client for the local G2O swarm routes (`/api/mcp/g2o-swarm/*`). The shapes
 * mirror `server/g2o-swarm/types.ts`; only the fields the UI reads are typed.
 */
import { authFetch } from "@/lib/session-token";

export type G2OSplit = "main" | "extended" | "authored";

/** A dataset run against one environment, e.g. WorkBench on Linear WB. */
export type G2OSuite = {
  id: string;
  label: string;
  split?: G2OSplit;
  dataset: { id: string; label: string };
  environment: { id: string; label: string };
  product: string;
  ready: boolean;
  reasons: string[];
};

/** Runs saved before suites existed ran WorkBench on Linear WB. */
export const LEGACY_SUITE_ID = "workbench-linear";

export type G2OTaskRow = {
  goalId: string;
  templateId: string;
  template: string;
  type: string;
  text: string;
};

export type G2ORunConfig = {
  suite?: string;
  /** Runs saved before the harness picker used the model API directly. */
  harness?: "direct" | "codex" | "antigravity" | "claude-code";
  thoughtLevel?: "low" | "medium" | "high" | "xhigh";
  skipJudgeAndClassifier?: boolean;
  goalIds: string[];
  trials: number;
  maxPersonaTurns: number;
  maxAgentSteps: number;
  agentModel: string;
  personaModel: string;
  judgeModel: string;
};

/** Display names for each harness. */
export const HARNESS_LABELS: Record<NonNullable<G2ORunConfig["harness"]>, string> = {
  direct: "Direct API",
  codex: "Codex App Server",
  antigravity: "Antigravity (agy acp)",
  "claude-code": "Claude Code",
};

/** Short harness names for tight spaces: the runs rail and the harness switch. */
export const HARNESS_SHORT_LABELS: Record<NonNullable<G2ORunConfig["harness"]>, string> = {
  direct: "Direct API",
  codex: "Codex",
  antigravity: "Antigravity",
  "claude-code": "Claude Code",
};

export type G2OAntigravityModels = {
  installed: boolean;
  installHint: string;
  currentValue: string | null;
  options: Array<{ value: string; name: string; description?: string }>;
};

export type G2ORunSummary = {
  id: string;
  createdAt: number;
  status: "running" | "done" | "errored" | "stopped";
  phase: string;
  suite: string;
  split?: G2OSplit;
  goals: number;
  sessions: number;
  statePassRate?: number;
  summary?: string;
  /** Missing from servers older than the runs rail. */
  harness?: NonNullable<G2ORunConfig["harness"]>;
  agentModel?: string;
  trials?: number;
  /** One per session, in order: its end-state result, or "open" until graded. */
  outcomes?: Array<"pass" | "fail" | "open">;
};

export type G2OToolCall = {
  name: string;
  args: unknown;
  ok: boolean;
  resultPreview: string;
  wroteKeys: string[];
};

export type G2OSession = {
  id: string;
  goalId: string;
  templateId: string;
  wave: number;
  trial: number;
  /** `role`: who the simulated user played (the suite's user role); missing on older runs. */
  persona: { id: string; name: string; style: string; role?: string };
  status: "queued" | "running" | "done" | "errored";
  error?: string;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
  toolCalls: G2OToolCall[];
  endReason?: string;
  selfReport?: "satisfied" | "unsure" | "frustrated" | null;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
  verification?: { pass: boolean; missingOrWrong: string[]; collateral: string[]; created: string[] };
  judge?:
    | { status: "graded"; score: number; verdict: string; passed: boolean; reason: string }
    | { status: "error"; error: string };
  signals?: {
    goal: string;
    behaviorTags: string[];
    primaryBehavior: string | null;
    outcome: string;
    inferredOutcome?: string;
    sentiment?: string;
    sentimentReason?: string;
    outcomeReason?: string;
  };
};

export type G2OSankeyNode = { id: string; stage: string; key: string; label: string; count: number };
export type G2OSankeyLink = { source: string; target: string; count: number; discordantCount?: number };

export type G2OReport = {
  sankey: { nodes: G2OSankeyNode[]; links: G2OSankeyLink[] };
  personas: Array<{
    persona: { id: string; name: string; style: string };
    disposition: string;
    label: string;
    sessions: number;
    passed: number;
  }>;
  useByOutcome: Record<"satisfied" | "neutral" | "dissatisfied" | "unclear", { pass: number; fail: number }>;
  goals: Array<{
    goalId: string;
    templateId: string;
    trials: number;
    verified: number;
    statePassed: number;
    judged: number;
    judgePassed: number;
    judgeErrors: number;
    verdict: string;
  }>;
  metrics: {
    sessions: number;
    statePassRate: number;
    judgePassRate: number | null;
    judgeStateAgreement: number | null;
    collateralSessions: number;
    toolCallsPerSession: number;
    toolErrorRate: number;
    latencyP50Ms: number;
    tokensPerSession: number;
  };
  summary: string;
};

export type G2ORun = {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: G2ORunSummary["status"];
  phase: string;
  error?: string;
  config: G2ORunConfig;
  waves: string[][];
  sessions: G2OSession[];
  unattributed: Array<{ wave: number; trial: number; keys: string[] }>;
  leftovers: string[];
  /** Set on a re-score: the run whose transcripts and end-state grades this reuses. */
  rescoredFrom?: string;
  report?: G2OReport;
};

const BASE = "/api/mcp/g2o-swarm";

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

const suiteQuery = (suite: string) => `?suite=${encodeURIComponent(suite)}`;

export async function fetchAntigravityModels(signal?: AbortSignal): Promise<G2OAntigravityModels> {
  return readJson(await authFetch(`${BASE}/antigravity/models`, { signal }));
}

export async function fetchSuites(signal?: AbortSignal): Promise<G2OSuite[]> {
  return (await readJson<{ suites: G2OSuite[] }>(await authFetch(`${BASE}/suites`, { signal }))).suites;
}

export async function fetchTasks(
  suite: string,
  signal?: AbortSignal,
): Promise<{ tasks: G2OTaskRow[]; defaults: G2ORunConfig; localOnly?: boolean }> {
  return readJson(await authFetch(`${BASE}/tasks${suiteQuery(suite)}`, { signal }));
}

export async function fetchPlan(suite: string, goalIds: string[], signal?: AbortSignal): Promise<string[][]> {
  const body = await readJson<{ waves: string[][] }>(
    await authFetch(`${BASE}/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suite, goalIds }),
      signal,
    }),
  );
  return body.waves;
}

export async function fetchRuns(signal?: AbortSignal): Promise<G2ORunSummary[]> {
  return (await readJson<{ runs: G2ORunSummary[] }>(await authFetch(`${BASE}/runs`, { signal }))).runs;
}

/**
 * One run. With `after` (the `updatedAt` the caller already has), the server
 * holds the request until the run changes or a short wait passes.
 */
export async function fetchRun(id: string, after?: number, signal?: AbortSignal): Promise<G2ORun> {
  const query = after === undefined ? "" : `?after=${after}`;
  return readJson(await authFetch(`${BASE}/runs/${encodeURIComponent(id)}${query}`, { signal }));
}

export async function startRun(config: Partial<G2ORunConfig>): Promise<string> {
  const body = await readJson<{ id: string }>(
    await authFetch(`${BASE}/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    }),
  );
  return body.id;
}

/** Re-scores a finished run with another judge model; returns the new run's id. */
export async function rescoreRun(id: string, judgeModel: string): Promise<string> {
  const body = await readJson<{ id: string }>(
    await authFetch(`${BASE}/runs/${encodeURIComponent(id)}/rescore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ judgeModel }),
    }),
  );
  return body.id;
}

export async function stopRun(id: string): Promise<void> {
  await readJson(await authFetch(`${BASE}/runs/${encodeURIComponent(id)}/stop`, { method: "POST" }));
}

/** One persona across every finished local run. */
export type G2OPersonaStats = {
  persona: { id: string; name: string; style: string };
  disposition: string;
  label: string;
  runs: number;
  sessions: number;
  graded: number;
  passed: number;
  judged: number;
  judgePassed: number;
  sentiment: Record<"satisfied" | "neutral" | "dissatisfied" | "unclear", number>;
  discordant: number;
  meanToolCalls: number;
};

/** The sessions of one finished run. */
export type G2OSessionGroup = {
  run: {
    id: string;
    suite: string;
    createdAt: number;
    /** Missing on servers older than the harness field. */
    harness?: G2ORunConfig["harness"];
    agentModel: string;
    personaModel?: string;
    statePassRate?: number;
  };
  sessions: G2OSession[];
};

const insightQuery = (suite: string | null) => (suite ? suiteQuery(suite) : "");

export async function fetchPersonaStats(suite: string | null, signal?: AbortSignal): Promise<G2OPersonaStats[]> {
  return (
    await readJson<{ personas: G2OPersonaStats[] }>(
      await authFetch(`${BASE}/insights/personas${insightQuery(suite)}`, { signal }),
    )
  ).personas;
}

export async function fetchSessionGroups(suite: string | null, signal?: AbortSignal): Promise<G2OSessionGroup[]> {
  return (
    await readJson<{ groups: G2OSessionGroup[] }>(
      await authFetch(`${BASE}/insights/sessions${insightQuery(suite)}`, { signal }),
    )
  ).groups;
}

/** TNT-LLM Session flow of one run (`server/g2o-swarm/flow/types.ts`). */
export type G2OFlowAxis = "goal" | "behavior" | "outcome" | "sentiment";
export type G2OFlowTone = "positive" | "neutral" | "negative";
export type G2OFlowBasis = "explicit" | "politeness_only" | "insufficient";

export type G2OFlowCategory = { id: string; name: string; description: string; tone?: G2OFlowTone };

export type G2OFlowSankeyNode = {
  id: string;
  stage: G2OFlowAxis;
  key: string;
  label: string;
  description: string;
  count: number;
  clickable: boolean;
  tone?: G2OFlowTone;
  passed: number;
  failed: number;
};

export type G2OFlowReport = {
  runId: string;
  createdAt: number;
  model: string;
  method: {
    name: string;
    batchSize: number;
    llmLabelLimit: number;
    llmLabeled: number;
    classifierLabeled: number;
    classifierAgreement: Partial<Record<G2OFlowAxis, number>>;
    labelErrors?: string[];
  };
  taxonomies: Record<
    G2OFlowAxis,
    { axis: G2OFlowAxis; categories: G2OFlowCategory[]; history: Array<{ step: "generate" | "update" | "review"; batch: number; categories: number }> }
  >;
  summaries: Array<{
    sessionId: string;
    goal: string;
    behavior: string;
    outcome: string;
    sentiment: string;
    quote: string;
    basis: G2OFlowBasis;
    tone: G2OFlowTone;
    error?: string;
  }>;
  labels: Array<{
    sessionId: string;
    personaId: string;
    labels: Record<G2OFlowAxis, { categoryId: string; source: "llm" | "classifier" | "fallback" }>;
    verified: boolean | null;
    partial: boolean;
    discordant: boolean;
  }>;
  sankey: {
    nodes: G2OFlowSankeyNode[];
    links: Array<{ source: string; target: string; count: number; discordantCount: number }>;
    foldedGoalCount: number;
  };
  personas: Array<{
    personaId: string;
    name: string;
    mood: string;
    tone: G2OFlowTone;
    moodReason: string;
    sessions: number;
    verified: number;
    passed: number;
    tones: Record<G2OFlowTone, number>;
    politenessOnly: number;
    discordant: number;
  }>;
  metrics: { sessions: number; verified: number; passed: number; positiveOnFailed: number; politenessOnlyOnFailed: number };
  usage: { calls: number; inputTokens: number; outputTokens: number };
};

export type G2OFlowStatus =
  | { state: "idle" }
  | { state: "running"; phase: string; done: number; total: number; startedAt: number; updatedAt: number }
  | { state: "error"; error: string }
  | { state: "done" };

export type G2OFlowState = { status: G2OFlowStatus; report: G2OFlowReport | null };

/** With `after` (the running status's `updatedAt`), the server holds the request until progress moves. */
export async function fetchFlow(runId: string, after?: number, signal?: AbortSignal): Promise<G2OFlowState> {
  const query = after === undefined ? "" : `?after=${after}`;
  return readJson(await authFetch(`${BASE}/runs/${encodeURIComponent(runId)}/flow${query}`, { signal }));
}

export async function startFlow(runId: string): Promise<G2OFlowStatus> {
  const body = await readJson<{ status: G2OFlowStatus }>(
    await authFetch(`${BASE}/runs/${encodeURIComponent(runId)}/flow`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }),
  );
  return body.status;
}
