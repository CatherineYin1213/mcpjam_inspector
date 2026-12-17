/**
 * Executes local evaluation suites against connected MCP servers across one or
 * more local ACP coding-agent harnesses (Codex, GitHub Copilot, Claude Code,
 * Antigravity, ...), grading transcripts with `@mcpjam/sdk/predicates`
 * (`@mcpjam/evaluators`) and attributing failures to the six-stage user-value
 * chain (`Connection -> Discovery -> Selection -> Tool call -> Response -> User value`).
 */
import { randomUUID } from "node:crypto";
import {
  allPredicatesPassed,
  evaluatePredicates,
  type IterationTranscript,
  type Predicate,
  type PredicateResult,
} from "@mcpjam/sdk/predicates";
import { AGENT_CLI_IDS, type AgentCliId } from "../../shared/agent-session-protocol.js";
import { MAX_LOCAL_EVAL_ITERATIONS } from "../../shared/local-eval-limits.js";
import { withEnvironmentRestore } from "../g2o-swarm/environment-restore.js";
import type { AgentConnectionFactory } from "../utils/agent-sessions/agent-connection.js";
import {
  localHostSetupProblem,
  LocalHostTurnError,
  openLocalHostSession,
  type LocalHostTurn,
} from "./local-host-driver.js";
import {
  assertUniqueCaseIds,
  getLocalEvalSuite,
  loadLocalEvalRun,
  requireCasePrompt,
  saveLocalEvalRun,
} from "./store.js";
import type {
  LocalEvalCase,
  LocalEvalCaseResult,
  LocalEvalFailureStage,
  LocalEvalHarnessSummary,
  LocalEvalPermissionPolicy,
  LocalEvalPermissionsSummary,
  LocalEvalPredicateOutcome,
  LocalEvalRun,
  StartLocalEvalRunInput,
} from "./types.js";

const activeRuns = new Map<string, { stop: boolean }>();
const MAX_CONCURRENT_SESSIONS = 3;
const VALID_POLICIES = new Set<LocalEvalPermissionPolicy>(["bypass", "approve", "deny"]);

const LOCAL_EVAL_SYSTEM_PROMPT =
  "You are running inside an automated MCP server evaluation. " +
  "Use the connected MCP server tools to fulfill the user's request directly and concisely.";

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function recordTurn(entry: LocalEvalCaseResult, turn: LocalHostTurn) {
  entry.assistantText = turn.text;
  entry.toolCalls = turn.toolCalls;
  entry.turns = turn.turns;
  entry.model = turn.model ?? entry.model;
  entry.costUsd = turn.costUsd;
  entry.permissions = turn.permissions;
  entry.usage = turn.usage;
}

function emptyPermissions(): LocalEvalPermissionsSummary {
  return { requested: 0, allowed: 0, rejected: 0, cancelled: 0 };
}

function buildPredicates(testCase: LocalEvalCase): Predicate[] {
  const predicates: Predicate[] = [];

  if (testCase.forbidToolErrors) {
    predicates.push({ type: "noToolErrors" });
  }

  for (const toolName of testCase.expectedTools) {
    const expectedArgs = testCase.expectedToolArgs?.[toolName];
    if (expectedArgs && Object.keys(expectedArgs).length > 0) {
      predicates.push({
        type: "toolCalledWith",
        toolName,
        args: { args: expectedArgs, argumentMatching: "partial" },
      });
    } else {
      predicates.push({ type: "toolCalledAtLeastOnce", toolName });
    }
  }

  for (const toolName of testCase.forbiddenTools) {
    predicates.push({ type: "toolNeverCalled", toolName });
  }

  if (
    testCase.polarity === "negative" &&
    testCase.forbiddenTools.length === 0 &&
    testCase.expectedTools.length === 0
  ) {
    predicates.push({ type: "onlyToolsCalled", toolNames: [] });
  }

  if (testCase.expectedSubstring?.trim()) {
    predicates.push({
      type: "responseContains",
      needle: testCase.expectedSubstring.trim(),
      caseSensitive: false,
    });
  }

  if (predicates.length === 0) {
    predicates.push({ type: "finalAssistantMessageNonEmpty" });
  }

  return predicates;
}

const STAGE_RANK: Record<LocalEvalFailureStage, number> = {
  connection: 0,
  discovery: 1,
  selection: 2,
  tool_call: 3,
  response: 4,
  user_value: 5,
};

function stageForPredicateFailure(
  result: PredicateResult,
  mcpToolCount: number,
  calledToolNames: Set<string>,
): LocalEvalFailureStage {
  const pred = result.predicate;
  switch (pred.type) {
    case "toolCalledAtLeastOnce":
      return mcpToolCount === 0 ? "discovery" : "selection";
    case "toolCalledWith":
      if (mcpToolCount === 0) return "discovery";
      return calledToolNames.has(pred.toolName.trim().toLowerCase())
        ? "tool_call"
        : "selection";
    case "toolNeverCalled":
    case "onlyToolsCalled":
    case "firstToolWas":
      return "selection";
    case "noToolErrors":
      return "tool_call";
    case "responseContains":
    case "responseMatches":
    case "finalAssistantMessageNonEmpty":
      return "response";
    default:
      return "user_value";
  }
}

export function gradeLocalEvalCase(
  testCase: LocalEvalCase,
  turn: Pick<LocalHostTurn, "text" | "toolCalls"> & {
    turns?: number;
    usage?: { inputTokens: number; outputTokens: number; totalTokens?: number };
  },
): {
  passed: boolean;
  reasons: string[];
  earliestFailedStage?: LocalEvalFailureStage;
  predicateResults: LocalEvalPredicateOutcome[];
} {
  const mcpCalls = turn.toolCalls.filter((call) => call.source === "mcp");
  const transcript: IterationTranscript = {
    toolCalls: mcpCalls.map((call) => ({
      toolName: call.name,
      arguments:
        call.args && typeof call.args === "object" && !Array.isArray(call.args)
          ? (call.args as Record<string, unknown>)
          : {},
    })),
    toolErrors: mcpCalls
      .filter((call) => !call.ok)
      .map((call) => ({
        toolName: call.name,
        kind: "protocol-error" as const,
        message: call.resultPreview || "Tool call failed",
      })),
    finalAssistantMessage: turn.text,
    turnCount: turn.turns ?? 1,
    usage: turn.usage
      ? {
          inputTokens: turn.usage.inputTokens,
          outputTokens: turn.usage.outputTokens,
          totalTokens:
            turn.usage.totalTokens ??
            turn.usage.inputTokens + turn.usage.outputTokens,
        }
      : undefined,
  };

  const predicates = buildPredicates(testCase);
  const rawResults = evaluatePredicates(transcript, predicates);
  const passed = allPredicatesPassed(rawResults);
  const calledNames = new Set(mcpCalls.map((c) => c.name.trim().toLowerCase()));

  let earliestFailedStage: LocalEvalFailureStage | undefined;
  const reasons: string[] = [];
  for (const res of rawResults) {
    if (!res.passed) {
      reasons.push(res.reason);
      const stage = stageForPredicateFailure(res, mcpCalls.length, calledNames);
      if (
        earliestFailedStage === undefined ||
        STAGE_RANK[stage] < STAGE_RANK[earliestFailedStage]
      ) {
        earliestFailedStage = stage;
      }
    }
  }

  return {
    passed,
    reasons,
    earliestFailedStage,
    predicateResults: rawResults.map((res) => ({
      type: res.predicate.type,
      passed: res.passed,
      reason: res.reason,
    })),
  };
}

export function summarizeLocalEvalRun(
  harnesses: readonly AgentCliId[],
  results: readonly LocalEvalCaseResult[],
  trials = 1,
): LocalEvalHarnessSummary[] {
  return harnesses.map((harnessId) => {
    const items = results.filter(
      (r) => r.harnessId === harnessId && (r.status === "done" || r.status === "errored"),
    );
    const passed = items.filter((r) => r.passed).length;

    const positiveItems = items.filter((r) => r.polarity !== "negative");
    const negativeItems = items.filter((r) => r.polarity === "negative");
    const positivePassed = positiveItems.filter((r) => r.passed).length;
    const negativePassed = negativeItems.filter((r) => r.passed).length;

    // pass^k: fraction of distinct cases where every trial succeeded (only when k > 1).
    let passAllTrialsRate: number | null = null;
    if (trials > 1 && items.length > 0) {
      const byCase = new Map<string, LocalEvalCaseResult[]>();
      for (const item of items) {
        const list = byCase.get(item.caseId) ?? [];
        list.push(item);
        byCase.set(item.caseId, list);
      }
      const completeCases = [...byCase.values()].filter((list) => list.length >= trials);
      if (completeCases.length > 0) {
        const allPassedCount = completeCases.filter((list) =>
          list.every((entry) => entry.passed),
        ).length;
        passAllTrialsRate = allPassedCount / completeCases.length;
      }
    }

    const allCalls = items.flatMap((r) => r.toolCalls);
    const mcpCalls = allCalls.filter((c) => c.source === "mcp");
    const totalTokens = items.reduce(
      (sum, { usage }) =>
        sum + (usage.totalTokens ?? usage.inputTokens + usage.outputTokens),
      0,
    );
    const totalCached = items.reduce((sum, r) => sum + r.usage.cachedReadTokens, 0);
    const totalTurns = items.reduce((sum, r) => sum + (r.turns || 1), 0);

    const reportedCosts = items
      .map((r) => r.costUsd)
      .filter((c): c is number => typeof c === "number" && Number.isFinite(c));
    const costUsdTotal =
      reportedCosts.length > 0
        ? reportedCosts.reduce((sum, c) => sum + c, 0)
        : null;

    const permissions = items.reduce<LocalEvalPermissionsSummary>(
      (acc, r) => ({
        requested: acc.requested + (r.permissions?.requested ?? 0),
        allowed: acc.allowed + (r.permissions?.allowed ?? 0),
        rejected: acc.rejected + (r.permissions?.rejected ?? 0),
        cancelled: acc.cancelled + (r.permissions?.cancelled ?? 0),
      }),
      emptyPermissions(),
    );

    const model = items.find((r) => r.model)?.model;

    return {
      harnessId,
      model,
      total: items.length,
      passed,
      passRate: items.length > 0 ? passed / items.length : 0,
      positiveTotal: positiveItems.length,
      positivePassed,
      positivePassRate:
        positiveItems.length > 0 ? positivePassed / positiveItems.length : null,
      negativeTotal: negativeItems.length,
      negativePassed,
      negativePassRate:
        negativeItems.length > 0 ? negativePassed / negativeItems.length : null,
      passAllTrialsRate,
      mcpToolCallsPerCase: items.length > 0 ? mcpCalls.length / items.length : 0,
      toolCallsPerCase: items.length > 0 ? allCalls.length / items.length : 0,
      toolErrorRate:
        mcpCalls.length > 0
          ? mcpCalls.filter((c) => !c.ok).length / mcpCalls.length
          : 0,
      turnsPerCase: items.length > 0 ? totalTurns / items.length : 0,
      latencyP50Ms: median(items.map((r) => r.latencyMs)),
      tokensPerCase: items.length > 0 ? totalTokens / items.length : 0,
      cachedTokensPerCase: items.length > 0 ? totalCached / items.length : 0,
      costUsdTotal,
      costUsdPerCase:
        costUsdTotal !== null && reportedCosts.length > 0
          ? costUsdTotal / reportedCosts.length
          : null,
      permissions,
    };
  });
}

function validateTrials(trials: number = 1): number {
  if (!Number.isSafeInteger(trials) || trials < 1) {
    throw new Error("Trials must be a positive integer.");
  }
  return Math.min(trials, MAX_LOCAL_EVAL_ITERATIONS);
}

function validateHarnesses(
  raw: readonly string[],
  skipInstallCheck: boolean,
): AgentCliId[] {
  const unique: AgentCliId[] = [];
  for (const id of raw) {
    if (!(AGENT_CLI_IDS as readonly string[]).includes(id)) {
      throw new Error(`Unknown local harness: ${id}`);
    }
    const cli = id as AgentCliId;
    if (!unique.includes(cli)) unique.push(cli);
  }
  if (unique.length === 0) {
    throw new Error("Select at least one local harness.");
  }
  if (!skipInstallCheck) {
    for (const cli of unique) {
      const problem = localHostSetupProblem(cli);
      if (problem) throw new Error(problem);
    }
  }
  return unique;
}

function parsePermissionPolicy(raw: unknown): LocalEvalPermissionPolicy {
  if (raw === undefined || raw === null || raw === "") return "approve";
  if (typeof raw === "string" && VALID_POLICIES.has(raw as LocalEvalPermissionPolicy)) {
    return raw as LocalEvalPermissionPolicy;
  }
  throw new Error(`Unknown permission policy: ${String(raw)}`);
}

async function mapLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        await fn(items[next++]);
      }
    }),
  );
}

export function reconcileOrphanedLocalEvalRun(run: LocalEvalRun): LocalEvalRun {
  if (run.status !== "running" || activeRuns.has(run.id)) {
    return run;
  }
  const now = Date.now();
  const updated: LocalEvalRun = {
    ...run,
    updatedAt: now,
    status: "stopped",
    phase: "Stopped (server restarted)",
    results: run.results.map((entry) =>
      entry.status === "running" || entry.status === "queued"
        ? {
            ...entry,
            status: "errored" as const,
            error: "Stopped (server restarted)",
          }
        : entry,
    ),
  };
  updated.summaries = summarizeLocalEvalRun(
    updated.harnesses,
    updated.results,
    updated.trials,
  );
  saveLocalEvalRun(updated, "update");
  return updated;
}

export function stopLocalEvalRun(id: string): boolean {
  const handle = activeRuns.get(id);
  if (handle) {
    handle.stop = true;
    return true;
  }
  const stored = loadLocalEvalRun(id);
  if (stored && stored.status === "running") {
    reconcileOrphanedLocalEvalRun(stored);
    return true;
  }
  return false;
}

function resolveSuiteForRun(input: StartLocalEvalRunInput): {
  id: string;
  name: string;
  cases: LocalEvalCase[];
} {
  if (input.inlineSuite) {
    const name = input.inlineSuite.name.trim();
    if (!name) throw new Error("Suite name is required.");
    const cases: LocalEvalCase[] = [];
    for (let index = 0; index < input.inlineSuite.cases.length; index += 1) {
      const raw = input.inlineSuite.cases[index];
      const prompt = requireCasePrompt(raw?.prompt, index);
      cases.push({
        id: raw.id?.trim() || `case_${index + 1}`,
        title: raw.title?.trim() || `Case ${index + 1}`,
        prompt,
        polarity: raw.polarity === "negative" ? "negative" : "positive",
        expectedTools: Array.isArray(raw.expectedTools)
          ? raw.expectedTools.map((t) => t.trim()).filter(Boolean)
          : [],
        forbiddenTools: Array.isArray(raw.forbiddenTools)
          ? raw.forbiddenTools.map((t) => t.trim()).filter(Boolean)
          : [],
        expectedToolArgs: raw.expectedToolArgs,
        expectedSubstring: raw.expectedSubstring?.trim() || undefined,
        forbidToolErrors: raw.forbidToolErrors ?? true,
      });
    }
    if (cases.length === 0) {
      throw new Error("Suite has no runnable prompt test cases.");
    }
    assertUniqueCaseIds(cases);
    return {
      id: input.inlineSuite.id?.trim() || input.suiteId?.trim() || `inline_${Date.now().toString(36)}`,
      name,
      cases,
    };
  }
  const suiteId = input.suiteId?.trim() ?? "";
  const suite = getLocalEvalSuite(suiteId);
  if (!suite) throw new Error(`Unknown local suite: ${suiteId}`);
  if (suite.cases.length === 0) throw new Error("Suite has no test cases.");
  assertUniqueCaseIds(suite.cases);
  return suite;
}

function buildQueuedRun(args: {
  suite: { id: string; name: string; cases: LocalEvalCase[] };
  harnesses: AgentCliId[];
  input: StartLocalEvalRunInput;
  trials: number;
  permissionPolicy: LocalEvalPermissionPolicy;
  launchGroupId?: string;
}): LocalEvalRun {
  const { suite, harnesses, input, trials, permissionPolicy, launchGroupId } = args;
  const results: LocalEvalCaseResult[] = [];
  for (let trial = 1; trial <= trials; trial += 1) {
    for (const testCase of suite.cases) {
      for (const harnessId of harnesses) {
        results.push({
          id: `${testCase.id}-${harnessId}-t${trial}`,
          caseId: testCase.id,
          caseTitle: testCase.title,
          prompt: testCase.prompt,
          polarity: testCase.polarity ?? "positive",
          harnessId,
          model: input.modelOverrides?.[harnessId]?.trim() || undefined,
          trial,
          status: "queued",
          passed: false,
          reasons: [],
          predicateResults: [],
          assistantText: "",
          toolCalls: [],
          turns: 0,
          costUsd: null,
          permissions: emptyPermissions(),
          usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0 },
          latencyMs: 0,
        });
      }
    }
  }
  const now = Date.now();
  return {
    id: `leval_${now.toString(36)}_${randomUUID().slice(0, 6)}`,
    ...(launchGroupId ? { launchGroupId } : {}),
    createdAt: now,
    updatedAt: now,
    status: "running",
    phase: `Starting ${results.length} evaluation run${results.length === 1 ? "" : "s"}`,
    suiteId: suite.id,
    suiteName: suite.name,
    harnesses,
    serverNames: input.serverNames,
    trials,
    permissionPolicy,
    modelOverrides: input.modelOverrides,
    results,
    summaries: summarizeLocalEvalRun(harnesses, results, trials),
  };
}

/** In-process options only. Never accepted as part of a run's HTTP input. */
type LocalRunOptions = Pick<
  Parameters<typeof openLocalHostSession>[0],
  "connect" | "turnTimeoutMs" | "reasoningEffort" | "onTrace"
>;

export function startLocalEvalRun(
  input: StartLocalEvalRunInput,
  options?: LocalRunOptions,
): LocalEvalRun {
  const suite = resolveSuiteForRun(input);
  if ([...activeRuns.values()].some((entry) => !entry.stop)) {
    throw new Error("A local evaluation run is already in progress.");
  }

  const trials = validateTrials(input.trials);
  const harnesses = validateHarnesses(input.harnesses, Boolean(options?.connect));
  const permissionPolicy = parsePermissionPolicy(input.permissionPolicy);
  const run = buildQueuedRun({ suite, harnesses, input, trials, permissionPolicy });

  saveLocalEvalRun(run, "create");
  const handle = { stop: false };
  activeRuns.set(run.id, handle);
  void executeLocalEvalRun(run, suite.cases, input, permissionPolicy, handle, options).finally(
    () => {
      activeRuns.delete(run.id);
    },
  );
  return run;
}

/**
 * Starts one independent `LocalEvalRun` per selected harness, sharing a
 * `launchGroupId` when multiple harnesses are launched together so each client
 * renders as its own native row while sibling runs remain linked for Compare.
 */
export function startLocalEvalLaunch(
  input: StartLocalEvalRunInput,
  options?: { connect?: AgentConnectionFactory; turnTimeoutMs?: number },
): { launchGroupId: string; runs: LocalEvalRun[] } {
  const suite = resolveSuiteForRun(input);
  if ([...activeRuns.values()].some((entry) => !entry.stop)) {
    throw new Error("A local evaluation run is already in progress.");
  }

  const trials = validateTrials(input.trials);
  const harnesses = validateHarnesses(input.harnesses, Boolean(options?.connect));
  const permissionPolicy = parsePermissionPolicy(input.permissionPolicy);
  const launchGroupId = `lgrp_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;

  const runs = harnesses.map((harnessId) => {
    const perHarnessOverrides = input.modelOverrides?.[harnessId]?.trim()
      ? { [harnessId]: input.modelOverrides[harnessId]!.trim() }
      : undefined;
    const perHarnessInput: StartLocalEvalRunInput = {
      ...input,
      harnesses: [harnessId],
      modelOverrides: perHarnessOverrides,
    };
    const run = buildQueuedRun({
      suite,
      harnesses: [harnessId],
      input: perHarnessInput,
      trials,
      permissionPolicy,
      launchGroupId,
    });
    saveLocalEvalRun(run, "create");
    const handle = { stop: false };
    activeRuns.set(run.id, handle);
    void executeLocalEvalRun(
      run,
      suite.cases,
      perHarnessInput,
      permissionPolicy,
      handle,
      options,
    ).finally(() => {
      activeRuns.delete(run.id);
    });
    return run;
  });

  return { launchGroupId, runs };
}

async function executeLocalEvalRun(
  run: LocalEvalRun,
  cases: readonly LocalEvalCase[],
  input: StartLocalEvalRunInput,
  permissionPolicy: LocalEvalPermissionPolicy,
  handle: { stop: boolean },
  options?: LocalRunOptions,
): Promise<void> {
  const caseById = new Map(cases.map((c) => [c.id, c]));
  let completed = 0;

  try {
    // Only opt in on a benchmark process. Personal servers can have the same names.
    const restore = process.env.G2O_EVAL_RESTORE === "1";
    const servers = input.mcpServers.map((server) => server.name);
    await mapLimit(run.results, MAX_CONCURRENT_SESSIONS, async (entry) => {
      if (handle.stop) return;
      const testCase = caseById.get(entry.caseId);
      if (!testCase) return;

      let startedAt: number | undefined;
      const runTrial = async () => {
        if (handle.stop) return;
        startedAt = Date.now();
        entry.status = "running";
        run.phase = `Running ${entry.harnessId}: ${entry.caseTitle} (${completed}/${run.results.length})`;
        saveLocalEvalRun(run, "update");

        let session: Awaited<ReturnType<typeof openLocalHostSession>> | null =
          null;
        try {
          session = await openLocalHostSession({
            cli: entry.harnessId,
            runId: run.id,
            sessionKey: entry.id,
            mcpServers: input.mcpServers,
            systemPrompt: LOCAL_EVAL_SYSTEM_PROMPT,
            permissionPolicy,
            model: input.modelOverrides?.[entry.harnessId]?.trim() || undefined,
            connect: options?.connect,
            turnTimeoutMs: options?.turnTimeoutMs,
            reasoningEffort: options?.reasoningEffort,
            onTrace: options?.onTrace,
          });
          const turn = await session.sendTurn(testCase.prompt);
          const verdict = gradeLocalEvalCase(testCase, turn);
          recordTurn(entry, turn);
          entry.passed = verdict.passed;
          entry.earliestFailedStage = verdict.earliestFailedStage;
          entry.reasons = verdict.reasons;
          entry.predicateResults = verdict.predicateResults;
        } finally {
          await session?.close();
          entry.latencyMs = Date.now() - startedAt;
        }
      };
      try {
        if (restore) {
          await withEnvironmentRestore(servers, runTrial, { strict: true });
        } else {
          await runTrial();
        }
        if (startedAt !== undefined) entry.status = "done";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof LocalHostTurnError) {
          recordTurn(entry, error.partial);
        }
        entry.status = "errored";
        entry.passed = false;
        entry.earliestFailedStage ??= "connection";
        entry.error = message;
        entry.reasons.push(message);
      } finally {
        if (entry.status !== "queued") completed += 1;
        run.summaries = summarizeLocalEvalRun(run.harnesses, run.results, run.trials);
        saveLocalEvalRun(run, "update");
      }
    });

    run.summaries = summarizeLocalEvalRun(run.harnesses, run.results, run.trials);
    if (handle.stop) {
      run.status = "stopped";
      run.phase = "Stopped";
    } else {
      run.status = "done";
      run.phase = "Done";
    }
  } catch (error) {
    run.status = handle.stop ? "stopped" : "errored";
    run.error = error instanceof Error ? error.message : String(error);
    run.phase = run.status === "stopped" ? "Stopped" : "Failed";
  } finally {
    saveLocalEvalRun(run, "update");
  }
}
