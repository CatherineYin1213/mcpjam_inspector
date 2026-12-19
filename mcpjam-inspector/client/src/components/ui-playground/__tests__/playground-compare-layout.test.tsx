import { useEffect, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { PlaygroundCompareLayout } from "../playground-compare-layout";
import { ComparePaneHeader } from "../compare-pane-frame";
import { reorderLaneIds } from "../compare-pane-drag";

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

const agents = [
  { id: "local:codex", label: "Codex" },
  { id: "local:claude-code", label: "Claude Code" },
] as const;

function Agents({
  order = agents,
  onReorderLanes,
  showSelection,
  solo,
  selected,
  mounted = () => undefined,
}: {
  order?: readonly { id: string; label: string }[];
  onReorderLanes?: (ids: string[]) => void;
  showSelection?: boolean;
  solo?: boolean;
  selected?: string;
  mounted?: (id: string) => void;
}) {
  return (
    <PlaygroundCompareLayout
      lanes={order}
      selectedLaneId={selected ?? order[0].id}
      solo={solo}
      onSelectLane={vi.fn()}
      onReorderLanes={onReorderLanes}
      showSelection={showSelection}
      gridTestId="compare-grid"
    >
      {(renderPanel) =>
        order.map((lane) =>
          renderPanel(lane.id, () => <Pane label={lane.label} mounted={() => mounted(lane.id)} />),
        )
      }
    </PlaygroundCompareLayout>
  );
}

function Pane({ label, mounted }: { label: string; mounted: () => void }) {
  useEffect(mounted, []);
  return <ComparePaneHeader label={label} />;
}

it("moves a lane to where it was dropped", () => {
  expect(reorderLaneIds(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  expect(reorderLaneIds(["a", "b", "c"], "a", "b")).toEqual(["b", "a", "c"]);
});

it("gives each pane a drag handle only when lanes can be reordered", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
  try {
    const { rerender } = render(<Agents onReorderLanes={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Reorder Codex" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reorder Claude Code" })).toBeInTheDocument();
    rerender(<Agents />);
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
  } finally {
    width.mockRestore();
  }
});

it("shows no drag handles when narrow panes become tabs", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(354);
  try {
    render(<Agents onReorderLanes={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
  } finally {
    width.mockRestore();
  }
});

it("keeps every pane mounted when the lanes change order", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
  const mounted = vi.fn();
  try {
    const { rerender } = render(<Agents onReorderLanes={vi.fn()} mounted={mounted} />);
    rerender(<Agents order={[agents[1], agents[0]]} onReorderLanes={vi.fn()} mounted={mounted} />);
    expect(mounted).toHaveBeenCalledTimes(2);
  } finally {
    width.mockRestore();
  }
});

it("keeps every pane mounted when a third lane turns the columns into tabs", () => {
  // Two lanes fit side by side in 800px; three need 848px, so they become tabs.
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  const mounted = vi.fn();
  const three = [...agents, { id: "local:copilot", label: "Copilot" }];
  try {
    const { rerender } = render(<Agents onReorderLanes={vi.fn()} mounted={mounted} />);
    expect(screen.getByRole("button", { name: "Reorder Codex" })).toBeInTheDocument();
    rerender(<Agents order={three} onReorderLanes={vi.fn()} mounted={mounted} />);
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
    expect(mounted.mock.calls.map(([id]) => id)).toEqual([
      "local:codex",
      "local:claude-code",
      "local:copilot",
    ]);
  } finally {
    width.mockRestore();
  }
});

it.each([1200, 354])("shows only the selected lane when solo, with no tab row or drag handles at %i px", (available) => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(available);
  try {
    const { container } = render(
      <Agents solo selected="local:claude-code" onReorderLanes={vi.fn()} />,
    );
    const visible = [...container.querySelectorAll("[data-compare-pane-slot]")].filter(
      (slot) => !(slot as HTMLElement).hidden,
    );
    expect(visible).toHaveLength(1);
    expect(visible[0]).toHaveTextContent("Claude Code");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Reorder / })).toBeNull();
  } finally {
    width.mockRestore();
  }
});

it("keeps every pane mounted when solo turns on and off", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
  const mounted = vi.fn();
  try {
    const { rerender } = render(<Agents onReorderLanes={vi.fn()} mounted={mounted} />);
    rerender(<Agents solo onReorderLanes={vi.fn()} mounted={mounted} />);
    rerender(<Agents onReorderLanes={vi.fn()} mounted={mounted} />);
    expect(mounted).toHaveBeenCalledTimes(2);
  } finally {
    width.mockRestore();
  }
});

it("does not ring the selected pane when it no longer picks the recipient", () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
  try {
    const { container, rerender } = render(<Agents />);
    expect(container.querySelector(".ring-1")).not.toBeNull();
    rerender(<Agents showSelection={false} />);
    expect(container.querySelector(".ring-1")).toBeNull();
  } finally {
    width.mockRestore();
  }
});
