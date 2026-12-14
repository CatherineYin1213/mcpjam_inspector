import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const { mockFetchSuites, mockFetchRuns } = vi.hoisted(() => ({
  mockFetchSuites: vi.fn(),
  mockFetchRuns: vi.fn(),
}));

vi.mock("@/lib/config", () => ({ HOSTED_MODE: false }));
vi.mock("../g2o-swarm-api", () => ({
  fetchSuites: (...args: unknown[]) => mockFetchSuites(...args),
  fetchRuns: (...args: unknown[]) => mockFetchRuns(...args),
}));

import { useG2OLocalMode } from "../use-g2o-local-mode";

describe("useG2OLocalMode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enables local G2O mode for signed-out viewers when suites exist even if unready", async () => {
    mockFetchSuites.mockResolvedValue([
      {
        id: "pubmedqa-pubmed",
        label: "PubMedQA on PubMed",
        dataset: { id: "pubmedqa", label: "PubMedQA" },
        environment: { id: "pubmed", label: "PubMed" },
        product: "PubMed",
        ready: false,
        reasons: ["Model key not configured"],
      },
    ]);
    mockFetchRuns.mockResolvedValue([]);

    const { result: signedIn } = renderHook(() =>
      useG2OLocalMode({ allowUnready: false }),
    );
    const { result: signedOut } = renderHook(() =>
      useG2OLocalMode({ allowUnready: true }),
    );

    await waitFor(() => {
      expect(signedOut.current.isLoading).toBe(false);
    });

    expect(signedIn.current.enabled).toBe(false);
    expect(signedOut.current.enabled).toBe(true);
  });

  it("enables local G2O mode when historical runs exist even if suites are unready", async () => {
    mockFetchSuites.mockResolvedValue([]);
    mockFetchRuns.mockResolvedValue([
      {
        id: "run-1",
        createdAt: 1,
        status: "done",
        phase: "done",
        suite: "workbench-jira",
        goals: 1,
        sessions: 1,
      },
    ]);

    const { result } = renderHook(() => useG2OLocalMode());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.enabled).toBe(true);
  });
});
