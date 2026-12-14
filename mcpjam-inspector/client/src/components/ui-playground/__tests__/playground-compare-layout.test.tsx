import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { PlaygroundCompareLayout } from "../playground-compare-layout";

const lanes = [
  { id: "model:My Model", label: "My Model", status: "running" },
  { id: "model:Another Model", label: "Another Model", status: "error" },
] as const;

it("shows the local agent selection prompt before a session pane is selected", () => {
  const renderPanels = vi.fn();
  render(
    <PlaygroundCompareLayout
      lanes={[]}
      selectedLaneId={null}
      onSelectLane={vi.fn()}
      gridTestId="compare-grid"
      emptyState="Select a client in the client picker to start."
    >
      {renderPanels}
    </PlaygroundCompareLayout>,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Select a client in the client picker to start.");
  expect(renderPanels).not.toHaveBeenCalled();
});

function Compare() {
  const [selected, select] = useState<string | null>(null);
  return (
    <PlaygroundCompareLayout
      lanes={lanes}
      selectedLaneId={selected}
      onSelectLane={select}
      gridTestId="compare-grid"
    >
      {(renderPanel) =>
        lanes.map((lane) => renderPanel(lane.id, () => lane.label))
      }
    </PlaygroundCompareLayout>
  );
}

it("links tabs, statuses and panels for model aliases containing spaces", async () => {
  const width = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(354);
  try {
    render(<Compare />);
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("My Model");
    expect(screen.getByRole("tab", { name: "My Model" }))
      .toHaveAccessibleDescription("Running");
    const other = screen.getByRole("tab", { name: "Another Model" });
    expect(other).toHaveAccessibleDescription("Failed");
    await userEvent.click(other);
    expect(other).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Another Model");
  } finally {
    width.mockRestore();
  }
});

it.each([354, 600])(
  "keeps status words screen-reader-only at %i px of available width",
  (availableWidth) => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(availableWidth);
    try {
      render(<Compare />);
      const tab = screen.getByRole("tab", { name: "My Model" });
      expect(tab).toHaveAccessibleDescription("Running");
      expect(screen.getByText("Running")).toHaveClass("sr-only", { exact: true });
      expect(tab).toHaveAttribute("title", "My Model");
    } finally {
      width.mockRestore();
    }
  },
);

it("marks pane slots for skin framing without replacing data-slot='tabs-content'", () => {
  const width = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(1200);
  try {
    render(<Compare />);
    const first = screen
      .getByText("My Model")
      .closest("[data-slot='tabs-content']");
    expect(first).toHaveAttribute("data-compare-pane-slot");
  } finally {
    width.mockRestore();
  }
});


it("selects the send target by pointer or keyboard focus in the side-by-side layout", async () => {
  const width = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(1200);
  try {
    render(<Compare />);
    const first = screen.getByText("My Model").closest("[data-slot='tabs-content']");
    const second = screen.getByText("Another Model").closest("[data-slot='tabs-content']");
    expect(first).toHaveClass("ring-1");
    if (!first || !second) throw new Error("Expected both client panes");
    fireEvent.pointerDown(second);
    expect(second).toHaveClass("ring-1");
    expect(first).not.toHaveClass("ring-1");
    fireEvent.focus(first);
    expect(first).toHaveClass("ring-1");
  } finally {
    width.mockRestore();
  }
});

it.each([
  { availableWidth: 862, tabbed: false },
  { availableWidth: 832, tabbed: true },
])("keeps three clients side by side at desktop width and switches to tabs when narrow: $availableWidth", ({ availableWidth, tabbed }) => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(availableWidth);
  const clients = [
    { id: "local:codex", label: "Codex" },
    { id: "local:copilot", label: "Copilot" },
    { id: "local:claude", label: "Claude Code" },
  ];
  try {
    render(
      <PlaygroundCompareLayout lanes={clients} selectedLaneId={null} onSelectLane={vi.fn()} gridTestId="compare-grid">
        {(renderPanel) => clients.map((client) => renderPanel(client.id, () => client.label))}
      </PlaygroundCompareLayout>,
    );
    if (tabbed) {
      expect(screen.getAllByRole("tab")).toHaveLength(3);
      expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    } else {
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.getByTestId("compare-grid")).toHaveClass("grid-cols-3");
      for (const client of clients) expect(screen.getByText(client.label)).toBeVisible();
    }
  } finally {
    width.mockRestore();
  }
});
