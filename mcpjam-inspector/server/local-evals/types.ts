/**
 * Local test-suite evaluation types for connected MCP servers driven by local
 * ACP coding-agent hosts (Codex, GitHub Copilot, Claude Code, Antigravity, ...).
 * Runs entirely on the developer's machine; nothing is sent to Convex.
 */
import type { AgentCliId, AgentMcpServer } from "../../shared/agent-session-protocol.js";

export type LocalEvalPermissionPolicy = "bypass" | "approve" | "deny";
export type LocalEvalCasePolarity = "positive" | "negative";
export type LocalEvalFailureStage =
  | "connection"
  | "discovery"
  | "selection"
  | "tool_call"
  | "response"
  | "user_value";

export type LocalEvalToolCall = {
  name: string;
  args: unknown;
  ok: boolean;
  ms: number;
  resultPreview: string;
  /** Distinguishes target MCP server calls from host-internal meta-tools. */
  source: "mcp" | "host_internal";
};

export type LocalEvalPermissionsSummary = {
  requested: number;
  allowed: number;
  rejected: number;
  cancelled: number;
};

export type LocalEvalPredicateOutcome = {
  type: string;
  passed: boolean;
  reason: string;
};

export type LocalEvalCase = {
  id: string;
  title: string;
  prompt: string;
  polarity: LocalEvalCasePolarity;
  /** Bare MCP tool names expected to succeed at least once during the case. */
  expectedTools: string[];
  /** Bare MCP tool names that must never be invoked during the case. */
  forbiddenTools: string[];
  /** Optional partial argument expectations keyed by bare MCP tool name. */
  expectedToolArgs?: Record<string, Record<string, unknown>>;
  /** Optional case-insensitive substring required in the final assistant reply. */
  expectedSubstring?: string;
  /** When true (default), any failed MCP tool call fails the case. */
  forbidToolErrors: boolean;
};

export type LocalEvalSuite = {
  id: string;
  name: string;
  description?: string;
  serverNames: string[];
  cases: LocalEvalCase[];
  createdAt: number;
  updatedAt: number;
};

export type LocalEvalCaseResult = {
  id: string;
  caseId: string;
  caseTitle: string;
  prompt: string;
  polarity: LocalEvalCasePolarity;
  harnessId: AgentCliId;
  model?: string;
  trial: number;
  status: "queued" | "running" | "done" | "errored";
  passed: boolean;
  earliestFailedStage?: LocalEvalFailureStage;
  reasons: string[];
  predicateResults: LocalEvalPredicateOutcome[];
  assistantText: string;
  toolCalls: LocalEvalToolCall[];
  turns: number;
  costUsd: number | null;
  permissions: LocalEvalPermissionsSummary;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedReadTokens: number;
    /** Host-reported total, including cache reads when the host counts them. */
    totalTokens?: number;
  };
  latencyMs: number;
  error?: string;
};

export type LocalEvalHarnessSummary = {
  harnessId: AgentCliId;
  model?: string;
  total: number;
  passed: number;
  passRate: number;
  positiveTotal: number;
  positivePassed: number;
  positivePassRate: number | null;
  negativeTotal: number;
  negativePassed: number;
  negativePassRate: number | null;
  /** Fraction of cases where all k trials passed (pass^k); null when trials === 1. */
  passAllTrialsRate: number | null;
  mcpToolCallsPerCase: number;
  toolCallsPerCase: number;
  toolErrorRate: number;
  turnsPerCase: number;
  latencyP50Ms: number;
  tokensPerCase: number;
  cachedTokensPerCase: number;
  costUsdTotal: number | null;
  costUsdPerCase: number | null;
  permissions: LocalEvalPermissionsSummary;
};

export type LocalEvalRun = {
  id: string;
  /** Shared across sibling per-client runs launched together in one bulk run. */
  launchGroupId?: string;
  createdAt: number;
  updatedAt: number;
  status: "running" | "done" | "errored" | "stopped";
  phase: string;
  error?: string;
  suiteId: string;
  suiteName: string;
  harnesses: AgentCliId[];
  serverNames: string[];
  trials: number;
  permissionPolicy: LocalEvalPermissionPolicy;
  modelOverrides?: Partial<Record<AgentCliId, string>>;
  results: LocalEvalCaseResult[];
  summaries: LocalEvalHarnessSummary[];
};

export type LocalEvalRunSummary = Pick<
  LocalEvalRun,
  | "id"
  | "launchGroupId"
  | "createdAt"
  | "updatedAt"
  | "status"
  | "phase"
  | "suiteId"
  | "suiteName"
  | "harnesses"
  | "serverNames"
  | "trials"
  | "permissionPolicy"
> & {
  totalCases: number;
  summaries: LocalEvalHarnessSummary[];
};

export type InlineLocalEvalSuite = {
  id?: string;
  name: string;
  cases: Array<Partial<LocalEvalCase>>;
};

export type StartLocalEvalRunInput = {
  suiteId?: string;
  inlineSuite?: InlineLocalEvalSuite;
  harnesses: AgentCliId[];
  mcpServers: AgentMcpServer[];
  serverNames: string[];
  trials?: number;
  permissionPolicy?: LocalEvalPermissionPolicy;
  modelOverrides?: Partial<Record<AgentCliId, string>>;
};
