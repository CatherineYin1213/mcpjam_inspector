/**
 * G2O swarm: shared types.
 *
 * A clean-room swarm for Goal2Outcome-Bench. It simulates users from a fixed
 * benchmark, runs an agent against a real MCP server, grades the end state
 * against the benchmark's expected outcome, and labels each
 * session on four axes (goal, behavior, outcome, sentiment). Nothing here is
 * derived from MCPJam's Enterprise-licensed server code; it builds on the
 * Apache-licensed `@mcpjam/sdk` and the public enum contracts in the client.
 */

/** One WorkBench project-management row, in the benchmark's own fields. */
export type WbRow = {
  task_id: string;
  task_name: string;
  assigned_to_email: string;
  list_name: "Backlog" | "In Progress" | "In Review" | "Completed" | string;
  due_date: string;
  board: string;
};

/** Expected end state of a task that changes data (WorkBench). */
export type StateDiffTruth = {
  kind: "state_diff";
  changed: Record<string, Partial<WbRow>>;
  created: WbRow[];
  deleted: string[];
};

/**
 * Expected answer of a read-only task, checked against the agent's replies:
 * `set` lists the papers that must be returned (LitSearch); `exact` holds one
 * answer (SimpleQA, FRAMES) or named fields (PubMedQA's pmid + final_decision).
 */
export type AnswerTruth =
  | { kind: "set"; items: Array<{ title: string; title_norm: string }> }
  | { kind: "exact"; answer?: string; fields?: Record<string, string> };

/** Expected end state of a CRM task (Databases or Finance). */
export type CrmStateDiffTruth = {
  kind: "state_diff";
  changed: Record<string, Record<string, string>>;
  created: Array<Record<string, string>>;
  deleted: string[];
};

export type CommTableDiff = {
  changed: Record<string, Record<string, string>>;
  created: Array<Record<string, string>>;
  deleted: string[];
};

/** Expected end state of a WorkBench communication (Gmail + Google Calendar) task. */
export type CommStateDiffTruth = {
  kind: "state_diff";
  emails: CommTableDiff;
  events: CommTableDiff;
  tables_touched?: string[];
};

/** Expected diagram structure of an authored visual task (Excalidraw / draw.io). */
export type SceneTruth = {
  kind: "scene";
  labels: string[];
  edges: Array<[string, string]>;
  directed?: boolean;
};

/** Expected answer/diff of an authored Cloudflare task. */
export type CloudTruth =
  | { kind: "exact"; value: string | number }
  | { kind: "set"; items: Array<string | number | Array<string | number>> }
  | {
      kind: "state_diff";
      changed: Record<string, Record<string, unknown>>;
      created: Array<Record<string, unknown>>;
      deleted: string[];
    };

export type TaskGroundTruth =
  | StateDiffTruth
  | AnswerTruth
  | CrmStateDiffTruth
  | CommStateDiffTruth
  | SceneTruth
  | CloudTruth;

/** The fields of a G2O task (`tasks*.jsonl`) this module reads. */
export type G2OTask = {
  goal_id: string;
  source: {
    benchmark: string;
    template_id?: string;
    base_template?: string;
    [field: string]: unknown;
  };
  type: "mutate" | "negative_noop" | "read" | string;
  mutates?: boolean;
  family?: string;
  servers?: string[];
  server_notes?: Record<string, string>;
  initial_state?: unknown;
  turns: string[];
  context?: string;
  expected_outcome?: string;
  ground_truth?: TaskGroundTruth;
  guardrails?: string[];
  /** How a task is graded, from the dataset row. */
  verifier?: {
    kind: string;
    k?: number;
    path?: string;
    min_label_recall?: number;
    min_edge_recall?: number;
  };
};

/** The state diff of a WorkBench task; every WorkBench row has one. */
export function stateDiffOf(task: G2OTask): StateDiffTruth {
  if (!task.ground_truth || task.ground_truth.kind !== "state_diff" || !("changed" in task.ground_truth)) {
    throw new Error(`${task.goal_id} has no state diff.`);
  }
  return task.ground_truth as StateDiffTruth;
}

/** Closed enums, mirroring the public client contract (`scenario-usage-filters.ts`). */
export const SESSION_OUTCOMES = [
  "completed",
  "partial",
  "unresolved",
  "errored",
  "unclear",
] as const;
export type SessionOutcome = (typeof SESSION_OUTCOMES)[number];

export const SESSION_SENTIMENTS = [
  "satisfied",
  "neutral",
  "frustrated",
  "gave_up",
  "unclear",
] as const;
export type SessionSentiment = (typeof SESSION_SENTIMENTS)[number];

export const BEHAVIOR_TAGS = [
  "looping",
  "errored_tool",
  "retried",
  "multi_tool",
  "two_tool",
  "single_call",
  "long_conversation",
  "no_tools",
] as const;
export type BehaviorTag = (typeof BEHAVIOR_TAGS)[number];

export type SelfReport = "satisfied" | "unsure" | "frustrated";

export type PersonaSpec = {
  id: string;
  name: string;
  /** How the simulated user writes; never what it asks for. */
  style: string;
  /** Who the simulated user played in this session (the suite's user role). */
  role?: string;
};

export type ChatMessage = {
  role: "user" | "assistant";
  text: string;
  at: number;
};

export type ToolCallRecord = {
  name: string;
  args: unknown;
  ok: boolean;
  ms: number;
  resultPreview: string;
  /** Issue keys this call wrote to (from its arguments or result). */
  wroteKeys: string[];
};

export type Verification = {
  pass: boolean;
  /** Expected changes that are missing or wrong. */
  missingOrWrong: string[];
  /** Changes this session made that the task did not ask for. */
  collateral: string[];
  /** Keys this session changed, with field diffs. */
  changed: Record<string, Record<string, [unknown, unknown]>>;
  created: string[];
};

export type JudgeResult =
  | {
      status: "graded";
      score: number;
      verdict: "pass" | "partial" | "fail";
      passed: boolean;
      reason: string;
    }
  | { status: "error"; error: string };

export type SessionSignals = {
  goal: string;
  behaviorTags: BehaviorTag[];
  primaryBehavior: BehaviorTag | null;
  /** Outcome from end-state verification (ground truth). */
  outcome: SessionOutcome;
  /** Outcome as an LLM reads the conversation, for comparison. */
  inferredOutcome?: SessionOutcome;
  sentiment?: SessionSentiment;
  sentimentReason?: string;
  outcomeReason?: string;
};

export type SessionRecord = {
  id: string;
  goalId: string;
  templateId: string;
  wave: number;
  trial: number;
  persona: PersonaSpec;
  status: "queued" | "running" | "done" | "errored";
  error?: string;
  messages: ChatMessage[];
  toolCalls: ToolCallRecord[];
  endReason?: "persona_ended" | "max_turns" | "agent_error" | "persona_error";
  selfReport?: SelfReport | null;
  usage: { inputTokens: number; outputTokens: number };
  latencyMs: number;
  verification?: Verification;
  judge?: JudgeResult;
  signals?: SessionSignals;
};

export type RunConfig = {
  /** Older runs always used the direct model API. */
  harness?: "direct" | "codex" | "antigravity" | "claude-code";
  reasoningEffort?: "medium";
  thoughtLevel?: "low" | "medium" | "high" | "xhigh";
  /** Skip LLM comparison judge and sentiment classifier (run end-state grading only). */
  skipJudgeAndClassifier?: boolean;
  /** Suite id (dataset × environment), e.g. `workbench-linear`. */
  suite: string;
  /** Set on runs saved before suites existed (always "linear_wb"). */
  server?: string;
  goalIds: string[];
  trials: number;
  maxPersonaTurns: number;
  maxAgentSteps: number;
  agentModel: string;
  personaModel: string;
  judgeModel: string;
};

export type SankeyStage = "goal" | "behavior" | "outcome" | "sentiment";

export type RunReport = {
  sankey: {
    nodes: Array<{
      id: string;
      stage: SankeyStage;
      key: string;
      label: string;
      count: number;
      clickable: boolean;
    }>;
    links: Array<{
      source: string;
      target: string;
      count: number;
      discordantCount?: number;
    }>;
    foldedGoalCount: number;
  };
  personas: Array<{
    persona: PersonaSpec;
    disposition: string;
    label: string;
    sessions: number;
    passed: number;
  }>;
  /** Satisfaction (USE) x end-state outcome. */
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
    verdict: "passed" | "failed" | "inconclusive";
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

export type RunRecord = {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: "running" | "done" | "errored" | "stopped";
  phase: string;
  error?: string;
  config: RunConfig;
  /** Set on a re-score: the run whose sessions were judged again. */
  rescoredFrom?: string;
  waves: string[][];
  sessions: SessionRecord[];
  /** Changes nobody's tool calls explain, per wave. */
  unattributed: Array<{ wave: number; trial: number; keys: string[] }>;
  /** Created issues the reset could not delete; remove them by hand. */
  leftovers: string[];
  report?: RunReport;
};
