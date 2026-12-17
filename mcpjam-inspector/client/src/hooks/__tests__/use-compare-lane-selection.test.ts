import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";
import { useCompareLaneSelection } from "../use-compare-lane-selection";

const local = (laneId: string) =>
  ({
    agent: { laneId },
    setEnabled: vi.fn(),
  }) as Partial<LocalAgentComparisonController> as LocalAgentComparisonController;

function setup(
  paneIds: string[],
  activeLocalAgents: LocalAgentComparisonController[],
) {
  const actions = {
    onAdditionalPaneCountChange: vi.fn(),
    onRemovePane: vi.fn(),
    clearPanes: vi.fn(),
    onComparingChange: vi.fn(),
  };
  const { result } = renderHook(() =>
    useCompareLaneSelection({ paneIds, activeLocalAgents, ...actions }),
  );
  return { ...actions, ...result.current };
}

it("closes a local agent the way unchecking it in the picker does", () => {
  const codex = local("local:codex");
  const claude = local("local:claude");
  const view = setup([], [codex, claude]);
  view.closeLane("local:codex");
  expect(codex.setEnabled).toHaveBeenCalledWith(false);
  expect(claude.setEnabled).not.toHaveBeenCalled();
  expect(view.onAdditionalPaneCountChange).toHaveBeenCalledWith(1);
  expect(view.onComparingChange).toHaveBeenCalledWith(true);
  expect(view.onRemovePane).not.toHaveBeenCalled();
});

it("closes a client pane and leaves Compare when one pane is left", () => {
  const view = setup(["pane-1", "pane-2"], []);
  view.closeLane("host:pane-2");
  expect(view.onRemovePane).toHaveBeenCalledWith("pane-2");
  expect(view.onComparingChange).toHaveBeenCalledWith(false);
});

it("keeps comparing when a client pane closes beside two local agents", () => {
  const view = setup(["pane-1"], [local("local:codex"), local("local:claude")]);
  view.closeLane("host:pane-1");
  expect(view.onComparingChange).toHaveBeenCalledWith(true);
});
