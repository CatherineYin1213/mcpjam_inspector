/**
 * Projects `LocalEvalRunSummary` records from `/api/mcp/local-evals/runs` into
 * the native `ProjectRunRow`, `SuiteRunHistoryRow`, and `ProjectRunHistoryDetail`
 * shapes used by Evaluate Overview (`ProjectRunsTable`) and Suite -> Runs
 * (`SuiteDetailOverview`), so local ACP runs render inline with real client
 * logos, models, metrics, and actions instead of a separate UI box.
 */
import type { ProjectRunRow } from "@/components/evals/project-runs-table";
import type { EvalSuiteRunListItem } from "@/components/evals/types";
import type { ProjectRunHistoryDetail } from "@/components/evals/use-project-run-history";
import {
  formatSuiteRunDate,
  type RunHistoryVerdict,
  type SuiteRunHistoryRow,
} from "../suite-detail-model";
import type { LocalEvalHarnessSummary, LocalEvalRunSummary } from "./local-evals-api";
import { harnessDisplayName, harnessLogoName } from "./suite-local-harness-prefs";

function primarySummary(
  run: LocalEvalRunSummary,
): LocalEvalHarnessSummary | undefined {
  return run.summaries[0];
}

function aggregateLocalStats(run: LocalEvalRunSummary): {
  total: number;
  passed: number;
  failed: number;
  passRate: number | null;
  latencyMs: number | null;
  tokens: number | null;
  toolCalls: number | null;
} {
  const summaries = run.summaries;
  if (summaries.length === 0) {
    return {
      total: run.totalCases,
      passed: 0,
      failed: 0,
      passRate: null,
      latencyMs: null,
      tokens: null,
      toolCalls: null,
    };
  }
  const total = summaries.reduce((sum, s) => sum + s.total, 0);
  const passed = summaries.reduce((sum, s) => sum + s.passed, 0);
  const failed = Math.max(0, total - passed);
  const passRate = total > 0 ? Math.round((passed / total) * 100) : null;
  const latencies = summaries
    .map((s) => s.latencyP50Ms)
    .filter((ms) => ms > 0);
  const latencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;
  const totalTokens = summaries.reduce(
    (sum, s) => sum + Math.round(s.tokensPerCase * s.total),
    0,
  );
  const totalCalls = summaries.reduce(
    (sum, s) =>
      sum + Math.round((s.mcpToolCallsPerCase ?? s.toolCallsPerCase) * s.total),
    0,
  );
  return {
    total,
    passed,
    failed,
    passRate,
    latencyMs,
    tokens: totalTokens > 0 ? totalTokens : null,
    toolCalls: total > 0 ? totalCalls : null,
  };
}

function mapLocalStatus(run: LocalEvalRunSummary): {
  status: ProjectRunRow["status"];
  result: ProjectRunRow["result"];
  verdict: RunHistoryVerdict;
  verdictLabel: string;
} {
  if (run.status === "running") {
    return {
      status: "running",
      result: "pending",
      verdict: "running",
      verdictLabel: "Running",
    };
  }
  if (run.status === "stopped") {
    return {
      status: "cancelled",
      result: "cancelled",
      verdict: "cancelled",
      verdictLabel: "Stopped",
    };
  }
  const stats = aggregateLocalStats(run);
  if (run.status === "errored" || (stats.total > 0 && stats.passed < stats.total)) {
    return {
      status: "completed",
      result: "failed",
      verdict: "failed",
      verdictLabel: "Failed",
    };
  }
  return {
    status: "completed",
    result: "passed",
    verdict: "passed",
    verdictLabel: "Passed",
  };
}

function clientNameForRun(run: LocalEvalRunSummary): string {
  if (run.harnesses.length === 1) {
    return harnessDisplayName(run.harnesses[0]);
  }
  return run.harnesses.map((id) => harnessDisplayName(id)).join(", ");
}

function modelsForRun(run: LocalEvalRunSummary): string[] {
  const models = run.summaries
    .map((s) => s.model?.trim())
    .filter((m): m is string => Boolean(m));
  return [...new Set(models)];
}

export type ProjectedLocalRun = {
  projectRow: ProjectRunRow;
  historyRow: SuiteRunHistoryRow;
  detail: ProjectRunHistoryDetail<EvalSuiteRunListItem>;
};

export function projectLocalRun(
  run: LocalEvalRunSummary,
  displayNumber: number,
  suiteNameOverride?: string | null,
): ProjectedLocalRun {
  const stats = aggregateLocalStats(run);
  const mapped = mapLocalStatus(run);
  const client = clientNameForRun(run);
  const primaryHarness = run.harnesses[0];
  const hostStyle = primaryHarness
    ? (harnessLogoName(primaryHarness) ?? primaryHarness)
    : undefined;
  const models = modelsForRun(run);
  const firstSummary = primarySummary(run);
  const runLabel = `L${displayNumber}`;
  const suiteName = suiteNameOverride ?? run.suiteName;

  const syntheticRunSummary: EvalSuiteRunListItem = {
    _id: run.id,
    suiteId: run.suiteId,
    createdBy: "local",
    runNumber: displayNumber,
    configRevision: "local",
    configSnapshot: {},
    status: mapped.status,
    result: mapped.result,
    source: "ui",
    client: {
      source: "attached_host",
      name: client,
      hostStyle,
      modelId: firstSummary?.model,
    },
    summary: {
      total: stats.total,
      passed: stats.passed,
      failed: stats.failed,
      passRate: stats.total > 0 ? stats.passed / stats.total : 0,
    },
    createdAt: run.createdAt,
    completedAt: run.status === "running" ? undefined : run.updatedAt,
  };

  const projectRow: ProjectRunRow = {
    _id: run.id,
    suiteId: run.suiteId,
    suiteName,
    suiteSource: "ui",
    runNumber: displayNumber,
    name: runLabel,
    status: mapped.status,
    result: mapped.result,
    summary:
      stats.total > 0
        ? {
            total: stats.total,
            passed: stats.passed,
            failed: stats.failed,
            passRate: stats.passed / stats.total,
          }
        : null,
    source: "ui",
    ciMetadata: null,
    createdBy: "local",
    createdByName: "Local",
    createdByImageUrl: null,
    createdAt: run.createdAt,
    completedAt: run.status === "running" ? null : run.updatedAt,
    durationMs: stats.latencyMs,
    serverNames: run.serverNames,
    client: syntheticRunSummary.client,
    runSummary: syntheticRunSummary,
  };

  const historyRow: SuiteRunHistoryRow = {
    runId: run.id,
    runLabel,
    date: run.createdAt,
    dateLabel: formatSuiteRunDate(run.createdAt),
    status: mapped.status,
    revision: String(run.updatedAt),
    verdict: mapped.verdict,
    verdictLabel: mapped.verdictLabel,
    passRate: stats.passRate,
    platform: "Local",
    source: "ui",
    client,
    hostStyle,
    models,
    latencyMs: stats.latencyMs,
    tokens: stats.tokens,
    toolCalls: stats.toolCalls,
  };

  const pendingCount =
    run.status === "running" ? Math.max(0, run.totalCases - stats.total) : 0;
  const detail: ProjectRunHistoryDetail<EvalSuiteRunListItem> = {
    run: syntheticRunSummary,
    iterations: [],
    metrics: {
      version: 1,
      computedAt: run.updatedAt,
      iterationCount: Math.max(stats.total, run.totalCases),
      results: {
        passed: stats.passed,
        failed: stats.failed,
        timedOut: 0,
        cancelled: run.status === "stopped" ? Math.max(0, run.totalCases - stats.total) : 0,
        pending: pendingCount,
        setupFailed: 0,
        skipped: 0,
        unscored: 0,
      },
      completedCount: stats.total,
      ...(stats.latencyMs != null
        ? { latencyP50Ms: stats.latencyMs, latencyP95Ms: stats.latencyMs }
        : {}),
      ...(stats.tokens != null ? { tokensTotal: stats.tokens } : {}),
      tokensMeasuredIterations: stats.tokens != null ? stats.total : 0,
      ...(stats.toolCalls != null ? { toolCallsTotal: stats.toolCalls } : {}),
      toolCallsMeasuredIterations: stats.toolCalls != null ? stats.total : 0,
      costedIterations: 0,
      hasRunnerReportedCost: false,
      models: run.summaries
        .filter((s) => Boolean(s.model?.trim()))
        .map((s) => ({
          model: s.model!.trim(),
          total: s.total,
          passed: s.passed,
          failed: Math.max(0, s.total - s.passed),
          timedOut: 0,
        })),
    },
  };

  return { projectRow, historyRow, detail };
}

/** Projects a newest-first list of local runs, assigning stable oldest-first L1..LN numbers. */
export function projectLocalRuns(
  runs: readonly LocalEvalRunSummary[],
  suiteNameById?: ReadonlyMap<string, string>,
): ProjectedLocalRun[] {
  const orderedOldestFirst = [...runs].sort((a, b) => a.createdAt - b.createdAt);
  const numberById = new Map<string, number>();
  orderedOldestFirst.forEach((run, index) => {
    numberById.set(run.id, index + 1);
  });
  return [...runs]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((run) =>
      projectLocalRun(
        run,
        numberById.get(run.id) ?? 1,
        suiteNameById?.get(run.suiteId) ?? null,
      ),
    );
}
