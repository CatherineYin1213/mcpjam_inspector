/**
 * Local-only Evaluate suite state for signed-out local builds (`!HOSTED_MODE && !projectId`).
 * Persists suites on disk via `/api/mcp/local-evals/suites` and projects them into
 * the native Evaluate UI shapes so Create Suite, Try sample suite, Suites, Overview,
 * and Run Setup work with zero Convex dependency.
 */
import { useCallback, useMemo, useState } from "react";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import type {
  EvalCase,
  EvalSuite,
  EvalSuiteOverviewEntry,
} from "@/components/evals/types";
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

const loadLocalEvalSuites = (_key: string, signal: AbortSignal) =>
  fetchLocalEvalSuites(signal);

export function isLocalEvalSuiteId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("lsuite_");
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
    isNegativeTest: item.polarity === "negative",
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
  const [nonce, setNonce] = useState(0);
  const query = useG2OQuery(
    enabled ? `local-eval-suites:${nonce}` : null,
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
      setNonce((n) => n + 1);
      return saved;
    },
    [],
  );

  const removeSuite = useCallback(async (suiteId: string) => {
    await deleteLocalEvalSuite(suiteId);
    setNonce((n) => n + 1);
  }, []);

  const isLoading = enabled && query.loading && query.data === null;

  return {
    isLoading,
    localSuites,
    projectedOverviewEntries,
    getProjectedCases,
    saveSuite,
    removeSuite,
    refresh: () => setNonce((n) => n + 1),
  };
}
