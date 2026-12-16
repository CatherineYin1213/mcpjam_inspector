/**
 * Local-only Evaluate suite state for signed-out local builds (`!HOSTED_MODE && !projectId`).
 * Persists suites on disk via `/api/mcp/local-evals/suites` and projects them into
 * the native Evaluate UI shapes so Create Suite, Try sample suite, Suites, Overview,
 * and Run Setup work with zero Convex dependency.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import type {
  EvalCase,
  EvalSuite,
  EvalSuiteOverviewEntry,
} from "@/components/evals/types";
import { failsOnToolError, withFailOnToolError } from "@/shared/tool-error-policy";
import { QUICKSTART_SUITE_TAG } from "@/components/evals/constants";
import { EXCALIDRAW_SERVER_NAME } from "@/lib/excalidraw-quick-connect";
import { EXCALIDRAW_QUICKSTART_SUITE_NAME } from "@/lib/evals/excalidraw-quickstart";
import { EXCALIDRAW_QUICKSTART_CASES } from "@/lib/evals/excalidraw-quickstart-cases";
import {
  deleteLocalEvalSuite,
  fetchLocalEvalSuites,
  saveLocalEvalSuite,
  type LocalEvalCase,
  type LocalEvalSuite,
} from "./local-evals-api";

const LOCAL_EVAL_PROJECT_ID = "local_evals";

let localSuitesRevision = 0;
const localSuitesListeners = new Set<() => void>();

function subscribeLocalSuitesRevision(listener: () => void) {
  localSuitesListeners.add(listener);
  return () => {
    localSuitesListeners.delete(listener);
  };
}

function getLocalSuitesRevision() {
  return localSuitesRevision;
}

export function notifyLocalEvalSuitesChanged() {
  localSuitesRevision += 1;
  for (const listener of localSuitesListeners) listener();
}

const loadLocalEvalSuites = (_key: string, signal: AbortSignal) =>
  fetchLocalEvalSuites(signal);

export function isLocalEvalSuiteId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("lsuite_");
}

export function isLocalEvalCaseId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("case_");
}

function extractExpectedTools(raw: unknown): {
  expectedTools: string[];
  expectedToolArgs?: Record<string, Record<string, unknown>>;
} {
  if (!Array.isArray(raw)) return { expectedTools: [] };
  const expectedTools: string[] = [];
  const expectedToolArgs: Record<string, Record<string, unknown>> = {};
  for (const call of raw) {
    if (!call || typeof call !== "object") continue;
    const record = call as { toolName?: unknown; arguments?: unknown };
    if (typeof record.toolName !== "string" || !record.toolName.trim()) {
      continue;
    }
    const name = record.toolName.trim();
    expectedTools.push(name);
    if (
      record.arguments &&
      typeof record.arguments === "object" &&
      !Array.isArray(record.arguments) &&
      Object.keys(record.arguments as Record<string, unknown>).length > 0
    ) {
      expectedToolArgs[name] = record.arguments as Record<string, unknown>;
    }
  }
  return {
    expectedTools,
    ...(Object.keys(expectedToolArgs).length > 0 ? { expectedToolArgs } : {}),
  };
}

/** A local write replaces the suite, so delete a selection in one write. */
export async function deleteLocalEvalCases(suiteId: string, ids: string[]) {
  const suites = await fetchLocalEvalSuites();
  const suite = suites.find((item) => item.id === suiteId);
  if (!suite) throw new Error("Local evaluation suite not found.");

  const removed = new Set(ids);
  const cases = suite.cases.filter((item) => !removed.has(item.id));
  if (cases.length === suite.cases.length) return;
  await saveLocalEvalSuite({ ...suite, cases });
  notifyLocalEvalSuitesChanged();
}

type LocalCaseSettings = {
  advancedConfig?: EvalCase["advancedConfig"];
  isNegativeTest?: boolean;
  predicates?: EvalCase["predicates"] | null;
};

function forbiddenToolsForSave(
  { isNegativeTest, predicates }: LocalCaseSettings,
  negativeTools: string[],
  previous: string[] = [],
): string[] {
  // The local runner enforces "No tools" only when the ban list is empty.
  // The form can still carry named checks after the user selects it.
  if (isNegativeTest && !negativeTools.length) return [];
  // Negative cases have an empty expectedToolCalls list. A ban on one tool
  // must not become a ban on every tool when only the prompt changes.
  if (predicates === undefined && !negativeTools.length) return previous;
  const banned = new Set(negativeTools);
  if (predicates && predicates.mode !== "inherit") {
    for (const check of predicates.list) {
      if (check.type === "toolNeverCalled") banned.add(check.toolName);
    }
  }
  return [...banned];
}

export async function createLocalEvalCase(
  args: Record<string, unknown> & LocalCaseSettings,
): Promise<string> {
  const suiteId = typeof args.suiteId === "string" ? args.suiteId : "";
  const suites = await fetchLocalEvalSuites();
  const suite = suites.find((item) => item.id === suiteId);
  if (!suite) {
    throw new Error("Local evaluation suite not found.");
  }
  const { expectedTools, expectedToolArgs } = extractExpectedTools(
    args.expectedToolCalls,
  );
  const isNegative = args.isNegativeTest === true;
  const newCase: Partial<LocalEvalCase> = {
    title: typeof args.title === "string" ? args.title : "Untitled case",
    prompt: typeof args.query === "string" ? args.query : "",
    polarity: isNegative ? "negative" : "positive",
    expectedTools: isNegative ? [] : expectedTools,
    forbiddenTools: forbiddenToolsForSave(args, isNegative ? expectedTools : []),
    expectedToolArgs,
    expectedSubstring:
      typeof args.expectedOutput === "string" ? args.expectedOutput : undefined,
    forbidToolErrors: failsOnToolError(args.advancedConfig),
  };
  const saved = await saveLocalEvalSuite({
    id: suite.id,
    name: suite.name,
    description: suite.description,
    serverNames: suite.serverNames,
    cases: [...suite.cases, newCase],
  });
  notifyLocalEvalSuitesChanged();
  return saved.cases.at(-1)?.id ?? "";
}

export async function updateLocalEvalCase(args: LocalCaseSettings & {
  testCaseId: string;
  title?: string;
  query?: string;
  expectedToolCalls?: unknown;
  expectedOutput?: string;
}): Promise<void> {
  const testCaseId =
    typeof args.testCaseId === "string" ? args.testCaseId : "";
  const suites = await fetchLocalEvalSuites();
  const suite = suites.find((item) =>
    item.cases.some((entry) => entry.id === testCaseId),
  );
  if (!suite) {
    throw new Error("Local test case not found.");
  }
  const nextCases = suite.cases.map((entry): LocalEvalCase => {
    if (entry.id !== testCaseId) return entry;
    const isNegative =
      typeof args.isNegativeTest === "boolean"
        ? args.isNegativeTest
        : entry.polarity === "negative";
    const toolUpdate =
      args.expectedToolCalls !== undefined
        ? extractExpectedTools(args.expectedToolCalls)
        : null;
    const forbiddenTools = forbiddenToolsForSave(
      args,
      isNegative && toolUpdate ? toolUpdate.expectedTools : [],
      entry.forbiddenTools,
    );
    const keepTargetedBan =
      entry.polarity === "negative" &&
      forbiddenTools.length > 0 &&
      !toolUpdate?.expectedTools.length;
    return {
      ...entry,
      ...(typeof args.title === "string" ? { title: args.title } : {}),
      ...(typeof args.query === "string" ? { prompt: args.query } : {}),
      polarity: isNegative || keepTargetedBan ? "negative" : "positive",
      ...(toolUpdate
        ? {
            expectedTools: isNegative ? [] : toolUpdate.expectedTools,
            expectedToolArgs: toolUpdate.expectedToolArgs,
          }
        : {}),
      forbiddenTools,
      forbidToolErrors:
        args.advancedConfig === undefined
          ? entry.forbidToolErrors
          : failsOnToolError(args.advancedConfig),
      ...(typeof args.expectedOutput === "string"
        ? { expectedSubstring: args.expectedOutput }
        : {}),
    };
  });
  await saveLocalEvalSuite({
    id: suite.id,
    name: suite.name,
    description: suite.description,
    serverNames: suite.serverNames,
    cases: nextCases,
  });
  notifyLocalEvalSuitesChanged();
}

export function projectLocalCaseToEvalCase(
  suiteId: string,
  item: LocalEvalCase,
): EvalCase {
  const expectedToolCalls = item.expectedTools.map((toolName) => ({
    toolName,
    arguments: item.expectedToolArgs?.[toolName] ?? {},
  }));
  return {
    _id: item.id,
    testSuiteId: suiteId,
    createdBy: "local",
    title: item.title,
    query: item.prompt,
    models: [],
    runs: 1,
    expectedToolCalls,
    localPolarity: item.polarity ?? "positive",
    isNegativeTest: item.polarity === "negative" && !item.forbiddenTools?.length,
    advancedConfig: withFailOnToolError(undefined, item.forbidToolErrors !== false),
    predicates: item.forbiddenTools?.length
      ? {
          mode: "extend",
          list: item.forbiddenTools.map((toolName) => ({
            type: "toolNeverCalled",
            toolName,
          })),
        }
      : undefined,
    scenario: item.expectedSubstring,
    expectedOutput: item.expectedSubstring,
  };
}

export function projectLocalSuiteToEvalSuite(suite: LocalEvalSuite): EvalSuite {
  const isQuickstart = suite.name === EXCALIDRAW_QUICKSTART_SUITE_NAME;
  return {
    _id: suite.id,
    createdBy: "local",
    projectId: LOCAL_EVAL_PROJECT_ID,
    name: suite.name,
    description: suite.description ?? "",
    configRevision: "local",
    environment: { servers: suite.serverNames },
    createdAt: suite.createdAt,
    updatedAt: suite.updatedAt,
    tags: isQuickstart ? [QUICKSTART_SUITE_TAG] : undefined,
    source: "ui",
  };
}

export function projectLocalSuiteToOverviewEntry(
  suite: LocalEvalSuite,
): EvalSuiteOverviewEntry {
  return {
    suite: projectLocalSuiteToEvalSuite(suite),
    latestRun: null,
    recentRuns: [],
    passRateTrend: [],
    totals: {
      passed: 0,
      failed: 0,
      runs: 0,
    },
  };
}

export function buildLocalExcalidrawQuickstartInput(): {
  name: string;
  description: string;
  serverNames: string[];
  cases: Array<Partial<LocalEvalCase>>;
} {
  return {
    name: EXCALIDRAW_QUICKSTART_SUITE_NAME,
    description:
      "Sample evaluation suite for the public Excalidraw MCP App server.",
    serverNames: [EXCALIDRAW_SERVER_NAME],
    cases: EXCALIDRAW_QUICKSTART_CASES.map((item) => {
      const expectedTools = (item.expectedToolCalls ?? [])
        .map((call) =>
          typeof call === "object" &&
          call !== null &&
          "toolName" in call &&
          typeof (call as { toolName?: unknown }).toolName === "string"
            ? (call as { toolName: string }).toolName
            : "",
        )
        .filter(Boolean);
      const isNegative = item.isNegativeTest === true;
      return {
        title: item.title,
        prompt: item.query,
        polarity: isNegative ? "negative" : "positive",
        expectedTools: isNegative ? [] : expectedTools,
        forbiddenTools: isNegative ? ["create_view"] : [],
        forbidToolErrors: true,
      };
    }),
  };
}

export function useLocalEvalSuites(enabled: boolean) {
  const revision = useSyncExternalStore(
    subscribeLocalSuitesRevision,
    getLocalSuitesRevision,
    getLocalSuitesRevision,
  );
  const query = useG2OQuery(
    enabled ? `local-eval-suites:${revision}` : null,
    loadLocalEvalSuites,
  );

  const localSuites = useMemo(() => query.data ?? [], [query.data]);

  const projectedOverviewEntries = useMemo<EvalSuiteOverviewEntry[]>(
    () => localSuites.map(projectLocalSuiteToOverviewEntry),
    [localSuites],
  );

  const casesBySuiteId = useMemo(() => {
    const map = new Map<string, EvalCase[]>();
    for (const suite of localSuites) {
      map.set(
        suite.id,
        suite.cases.map((item) => projectLocalCaseToEvalCase(suite.id, item)),
      );
    }
    return map;
  }, [localSuites]);

  const getProjectedCases = useCallback(
    (suiteId: string | null | undefined): EvalCase[] => {
      if (!suiteId) return [];
      return casesBySuiteId.get(suiteId) ?? [];
    },
    [casesBySuiteId],
  );

  const saveSuite = useCallback(
    async (input: {
      id?: string;
      name: string;
      description?: string;
      serverNames: string[];
      cases: Array<Partial<LocalEvalCase>>;
    }) => {
      const saved = await saveLocalEvalSuite(input);
      notifyLocalEvalSuitesChanged();
      return saved;
    },
    [],
  );

  const removeSuite = useCallback(async (suiteId: string) => {
    await deleteLocalEvalSuite(suiteId);
    notifyLocalEvalSuitesChanged();
  }, []);

  const isLoading = enabled && query.loading && query.data === null;

  return {
    isLoading,
    localSuites,
    projectedOverviewEntries,
    getProjectedCases,
    saveSuite,
    removeSuite,
    refresh: notifyLocalEvalSuitesChanged,
  };
}
