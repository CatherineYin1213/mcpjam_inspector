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
  isLocalEvalSuiteId,
  projectLocalSuiteToOverviewEntry,
  useLocalEvalSuites,
} from "../use-local-eval-suites";
import { EXCALIDRAW_QUICKSTART_SUITE_NAME } from "@/lib/evals/excalidraw-quickstart";
import { QUICKSTART_SUITE_TAG } from "@/components/evals/constants";

describe("useLocalEvalSuites", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
