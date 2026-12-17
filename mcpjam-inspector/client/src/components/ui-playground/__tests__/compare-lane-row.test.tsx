import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ComparePaneHeader } from "../compare-pane-frame";
import { PlaygroundCompareLayout } from "../playground-compare-layout";

const ALL = [
  { id: "local:codex", label: "Codex" },
  { id: "local:copilot", label: "Copilot" },
  { id: "local:claude", label: "Claude Code" },
];
const paneRender = vi.fn();

function Pane({ label }: { label: string }) {
  paneRender(label);
  return <ComparePaneHeader label={label} />;
}

function Compare({ closable = true }: { closable?: boolean }) {
  const [lanes, setLanes] = useState(ALL);
  return (
    <PlaygroundCompareLayout
      lanes={lanes}
      selectedLaneId={null}
      onSelectLane={vi.fn()}
      onCloseLane={
        closable
          ? (id) => setLanes((all) => all.filter((lane) => lane.id !== id))
          : undefined
      }
      gridTestId="compare-grid"
    >
      {(renderPanel) =>
        lanes.map((lane) =>
          renderPanel(lane.id, () => <Pane label={lane.label} />),
        )
      }
    </PlaygroundCompareLayout>
  );
}

const columnsOf = () =>
  screen.getByTestId("compare-grid").style.gridTemplateColumns;
const handle = (name: string) => screen.getByRole("separator", { name });

// 1232 leaves 1200 for three lanes after two 16px gaps.
let rowWidth = 1232;
beforeEach(() => {
  rowWidth = 1232;
  paneRender.mockClear();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => rowWidth,
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
});

it("drags the edge between two panes without re-rendering any pane", () => {
  render(<Compare />);
  expect(columnsOf()).toBe("");
  const grip = handle("Resize Codex and Copilot");
  expect(grip).toHaveAttribute("aria-valuenow", "400");
  const renders = paneRender.mock.calls.length;

  fireEvent.pointerDown(grip, { button: 0, clientX: 400, pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 450, pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 500, pointerId: 1 });
  expect(grip).toHaveAttribute("aria-valuenow", "500");
  expect(handle("Resize Copilot and Claude Code")).toHaveAttribute(
    "aria-valuenow",
    "300",
  );
  fireEvent.pointerUp(grip, { pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 600, pointerId: 1 });
  expect(grip).toHaveAttribute("aria-valuenow", "500");
  expect(paneRender).toHaveBeenCalledTimes(renders);
});

it("stops at the minimum width and returns to equal on double-click", () => {
  render(<Compare />);
  const grip = handle("Resize Codex and Copilot");
  fireEvent.pointerDown(grip, { button: 0, clientX: 400, pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 5, pointerId: 1 });
  expect(grip).toHaveAttribute("aria-valuenow", "240");
  fireEvent.doubleClick(grip);
  expect(columnsOf()).toBe("");
});

it("resizes with the arrow keys", () => {
  render(<Compare />);
  const grip = handle("Resize Copilot and Claude Code");
  fireEvent.keyDown(grip, { key: "ArrowRight" });
  expect(grip).toHaveAttribute("aria-valuenow", "424");
  fireEvent.keyDown(grip, { key: "ArrowLeft" });
  expect(grip).toHaveAttribute("aria-valuenow", "400");
});

it("closes panes until one is left, and the last one has no close button", async () => {
  render(<Compare />);
  await userEvent.click(screen.getByRole("button", { name: "Close Copilot" }));
  expect(screen.queryByText("Copilot")).toBeNull();
  expect(handle("Resize Codex and Claude Code")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close Codex" }));
  expect(screen.getByText("Claude Code")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
  expect(screen.queryByRole("separator")).toBeNull();
});

it("shows no grips in the narrow tabbed layout and no close button when lanes are fixed", () => {
  rowWidth = 600;
  render(<Compare closable={false} />);
  expect(screen.getAllByRole("tab")).toHaveLength(3);
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
});

it("puts the grips on the same line as the surrounding panel's dividers", () => {
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return this.dataset.slot === "resizable-panel-group"
        ? new DOMRect(0, 48, 1200, 852)
        : new DOMRect(0, 128, 16, 608);
    });
  render(
    <div data-slot="resizable-panel-group">
      <Compare />
    </div>,
  );
  // The panel's middle is at 474, 346 below the top of the row.
  const grip = handle("Resize Codex and Copilot").lastElementChild;
  expect(grip).toHaveStyle({ top: "346px" });
  rect.mockRestore();
});
