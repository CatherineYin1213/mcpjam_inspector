import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePlaygroundView } from "../use-playground-view";

const codex = { agent: { laneId: "local:codex" } };
const copilot = { agent: { laneId: "local:copilot" } };

function setup(selected: string | null, active = [codex, copilot]) {
  const setSelected = vi.fn();
  const hook = renderHook(() =>
    usePlaygroundView({
      localAgentsOnly: true,
      active,
      selectedLaneId: selected,
      setSelectedLaneId: setSelected,
    }),
  );
  return { hook, setSelected };
}

describe("usePlaygroundView", () => {
  it("starts in Compare, where turning an agent on does not pick it", () => {
    const { hook, setSelected } = setup(null);
    expect(hook.result.current.view).toBe("compare");
    expect(hook.result.current.focusedLaneId).toBeNull();
    act(() => hook.result.current.onTurnedOn("local:copilot"));
    expect(setSelected).not.toHaveBeenCalled();
  });

  it("in Focus, shows the agent just turned on", () => {
    const { hook, setSelected } = setup(null);
    act(() => hook.result.current.setView("focus"));
    act(() => hook.result.current.onTurnedOn("local:copilot"));
    expect(setSelected).toHaveBeenCalledWith("local:copilot");
  });

  it("in Focus, falls back to the first agent when the picked one is off", () => {
    const { hook } = setup("local:copilot", [codex]);
    act(() => hook.result.current.setView("focus"));
    expect(hook.result.current.focusedLaneId).toBe("local:codex");
  });

  it("is never Focus outside local mode", () => {
    const hook = renderHook(() =>
      usePlaygroundView({
        localAgentsOnly: false,
        active: [codex],
        selectedLaneId: null,
        setSelectedLaneId: vi.fn(),
      }),
    );
    act(() => hook.result.current.setView("focus"));
    expect(hook.result.current.focusView).toBe(false);
  });
});
