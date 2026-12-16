import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const { mockFetchSuites, mockSaveSuite, mockDeleteSuite } = vi.hoisted(() => ({
  mockFetchSuites: vi.fn(),
  mockSaveSuite: vi.fn(),
  mockDeleteSuite: vi.fn(),
}));

vi.mock("../local-evals-api", () => ({
  fetchLocalEvalSuites: (...args: unknown[]) => mockFetchSuites(...args),
  saveLocalEvalSuite: (...args: unknown[]) => mockSaveSuite(...args),
  deleteLocalEvalSuite: (...args: unknown[]) => mockDeleteSuite(...args),
}));

import {
  buildLocalExcalidrawQuickstartInput,
  createLocalEvalCase,
  deleteLocalEvalCases,
  isLocalEvalSuiteId,
  projectLocalCaseToEvalCase,
  updateLocalEvalCase,
  projectLocalSuiteToOverviewEntry,
  useLocalEvalSuites,
} from "../use-local-eval-suites";
import { convertEvalCaseToLocal } from "../convert-eval-suite";
import type { LocalEvalSuite } from "../local-evals-api";
import { EXCALIDRAW_QUICKSTART_SUITE_NAME } from "@/lib/evals/excalidraw-quickstart";
import { QUICKSTART_SUITE_TAG } from "@/components/evals/constants";

describe("useLocalEvalSuites", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const localSuite: LocalEvalSuite = {
    id: "lsuite_demo",
    name: "Local tools",
    serverNames: ["Fixture"],
    createdAt: 1,
    updatedAt: 2,
    cases: [
      {
        id: "case_quiet",
        title: "Do not echo",
        prompt: "Reply with 7 without echoing",
        polarity: "negative",
        expectedTools: [],
        forbiddenTools: ["echo"],
        expectedSubstring: "7",
        forbidToolErrors: false,
      },
    ],
  };

  it("keeps local rules when editing the prompt and preparing an inline run", async () => {
    const original = localSuite.cases[0];
    const projected = projectLocalCaseToEvalCase(localSuite.id, original);
    expect(projected.isNegativeTest).toBe(false);
    expect(convertEvalCaseToLocal(projected)).toMatchObject(original);

    mockFetchSuites.mockResolvedValueOnce([localSuite]);
    await updateLocalEvalCase({
      testCaseId: original.id,
      query: "Say 7",
      expectedToolCalls: [],
      isNegativeTest: projected.isNegativeTest,
      predicates: projected.predicates,
      advancedConfig: projected.advancedConfig,
    });
    expect(mockSaveSuite).toHaveBeenCalledWith(
      expect.objectContaining({ cases: [{ ...original, prompt: "Say 7" }] }),
    );
  });

  it("keeps a blanket ban distinct from a ban on one tool", () => {
    const original = { ...localSuite.cases[0], forbiddenTools: [] };
    const projected = projectLocalCaseToEvalCase(localSuite.id, original);
    expect(projected.isNegativeTest).toBe(true);
    expect(convertEvalCaseToLocal(projected)).toMatchObject(original);
  });

  it("saves an explicit No tools choice even with a named ban in the form", async () => {
    const original = localSuite.cases[0];
    const { predicates } = projectLocalCaseToEvalCase(localSuite.id, original);
    const form = { isNegativeTest: true, expectedToolCalls: [], predicates };
    mockFetchSuites.mockResolvedValueOnce([localSuite]);
    mockSaveSuite.mockResolvedValueOnce(localSuite);
    await createLocalEvalCase({ ...form, suiteId: localSuite.id, query: "Say 7" });
    expect(mockSaveSuite.mock.calls[0][0].cases.at(-1)).toMatchObject({
      polarity: "negative",
      expectedTools: [],
      forbiddenTools: [],
    });

    mockFetchSuites.mockResolvedValueOnce([localSuite]);
    await updateLocalEvalCase({ ...form, testCaseId: original.id });
    expect(mockSaveSuite).toHaveBeenLastCalledWith(
      expect.objectContaining({ cases: [{ ...original, forbiddenTools: [] }] }),
    );
  });

  it("saves the tool error policy on create and restores the default when cleared", async () => {
    mockFetchSuites
      .mockResolvedValueOnce([localSuite])
      .mockResolvedValueOnce([localSuite]);
    mockSaveSuite.mockResolvedValueOnce(localSuite);
    await createLocalEvalCase({
      suiteId: localSuite.id,
      query: "Add two and three",
      advancedConfig: { failOnToolError: false },
    });
    expect(mockSaveSuite.mock.calls[0][0].cases.at(-1).forbidToolErrors).toBe(
      false,
    );
    await updateLocalEvalCase({ testCaseId: "case_quiet", advancedConfig: {} });
    expect(mockSaveSuite.mock.calls[1][0].cases[0].forbidToolErrors).toBe(true);
  });

  it("deletes a batch in one write and preserves the remaining case", async () => {
    const item = localSuite.cases[0];
    mockFetchSuites.mockResolvedValueOnce([
      {
        ...localSuite,
        cases: [item, { ...item, id: "case_a" }, { ...item, id: "case_b" }],
      },
    ]);
    await deleteLocalEvalCases(localSuite.id, ["case_a", "case_b"]);
    expect(mockSaveSuite).toHaveBeenCalledTimes(1);
    expect(mockSaveSuite).toHaveBeenCalledWith(localSuite);
  });

  it("rejects a failed local delete without reporting success", async () => {
    mockFetchSuites.mockResolvedValueOnce([localSuite]);
    mockSaveSuite.mockRejectedValueOnce(new Error("Disk full"));
    await expect(
      deleteLocalEvalCases(localSuite.id, ["case_quiet"]),
    ).rejects.toThrow("Disk full");
  });

  it("recognizes local suite IDs by lsuite_ prefix", () => {
    expect(isLocalEvalSuiteId("lsuite_abc_123")).toBe(true);
    expect(isLocalEvalSuiteId("convex_suite_123")).toBe(false);
    expect(isLocalEvalSuiteId(null)).toBe(false);
  });

  it("builds Excalidraw quickstart input with cases and projects quickstart tag", () => {
    const input = buildLocalExcalidrawQuickstartInput();
    expect(input.name).toBe(EXCALIDRAW_QUICKSTART_SUITE_NAME);
    expect(input.serverNames).toEqual(["Excalidraw (App)"]);
    expect(input.cases.length).toBeGreaterThan(0);

    const overview = projectLocalSuiteToOverviewEntry({
      id: "lsuite_1",
      name: input.name,
      description: input.description,
      serverNames: input.serverNames,
      cases: [],
      createdAt: 100,
      updatedAt: 200,
    });
    expect(overview.suite._id).toBe("lsuite_1");
    expect(overview.suite.tags).toEqual([QUICKSTART_SUITE_TAG]);
  });

  it("loads, saves, projects cases, and deletes local suites when enabled", async () => {
    const sampleSuite = {
      id: "lsuite_demo",
      name: "Demo Suite",
      serverNames: ["Excalidraw (App)"],
      cases: [
        {
          id: "case_1",
          title: "Draw box",
          prompt: "Draw a rectangle",
          polarity: "positive" as const,
          expectedTools: ["create_view"],
          forbidToolErrors: true,
        },
      ],
      createdAt: 1,
      updatedAt: 2,
    };

    mockFetchSuites.mockResolvedValueOnce([sampleSuite]);
    mockSaveSuite.mockResolvedValueOnce(sampleSuite);
    mockFetchSuites.mockResolvedValueOnce([sampleSuite]);
    mockDeleteSuite.mockResolvedValueOnce(undefined);
    mockFetchSuites.mockResolvedValueOnce([]);

    const { result } = renderHook(() => useLocalEvalSuites(true));

    await waitFor(() => {
      expect(result.current.projectedOverviewEntries).toHaveLength(1);
    });

    const cases = result.current.getProjectedCases("lsuite_demo");
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      _id: "case_1",
      title: "Draw box",
      query: "Draw a rectangle",
      expectedToolCalls: [{ toolName: "create_view", arguments: {} }],
    });

    await act(async () => {
      await result.current.saveSuite({
        name: "Demo Suite",
        serverNames: ["Excalidraw (App)"],
        cases: [],
      });
    });
    expect(mockSaveSuite).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.removeSuite("lsuite_demo");
    });
    expect(mockDeleteSuite).toHaveBeenCalledWith("lsuite_demo");
  });
});
