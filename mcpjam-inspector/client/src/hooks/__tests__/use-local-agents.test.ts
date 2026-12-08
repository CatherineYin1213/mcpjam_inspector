import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/hooks/useAgentSessionsAvailable", () => ({
  useAgentSessionsAvailable: () => true,
}));

import { useLocalAgents } from "../use-local-agents";

beforeEach(() => {
  localStorage.clear();
});

describe("useLocalAgents", () => {
  it("offers Codex, Copilot and Claude Code, selected independently", () => {
    const { result } = renderHook(() => useLocalAgents("p1", true, 0));
    expect(result.current.agents.map((local) => local.agent.label)).toEqual([
      "Codex",
      "Copilot",
      "Claude Code",
    ]);
    expect(result.current.enabled).toBe(false);

    act(() => result.current.agents[2]!.setEnabled(true));
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "claude-code",
    ]);
    expect(result.current.enabled).toBe(true);
  });

  it("keeps each project's selection and each agent's selection apart", () => {
    const first = renderHook(() => useLocalAgents("p1", true, 0));
    act(() => first.result.current.agents[2]!.setEnabled(true));
    const other = renderHook(() => useLocalAgents("p2", true, 0));
    expect(other.result.current.enabled).toBe(false);
    expect(first.result.current.agents[0]!.enabled).toBe(false);
  });

  it("never lets the grid hold more than three panes", () => {
    const { result } = renderHook(() => useLocalAgents("p1", true, 2));
    act(() => result.current.agents[0]!.setEnabled(true));
    act(() => result.current.agents[1]!.setEnabled(true));
    // Two panes already exist, so only the first agent fits.
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "codex",
    ]);
  });

  it("offers nothing when local agents are not allowed", () => {
    const { result } = renderHook(() => useLocalAgents("p1", false, 0));
    expect(result.current.available).toBe(false);
    expect(result.current.enabled).toBe(false);
  });

  it("does not send a turn to anyone when a selected agent is not ready", () => {
    const { result } = renderHook(() => useLocalAgents("p1", true, 0));
    act(() => result.current.agents[0]!.setEnabled(true));
    const sent = result.current.send({
      text: "hello",
      files: [],
      prependMessages: [],
    } as never);
    expect(sent).toBe(false);
    expect(result.current.notices.join(" ")).toContain("Codex");
  });
});
