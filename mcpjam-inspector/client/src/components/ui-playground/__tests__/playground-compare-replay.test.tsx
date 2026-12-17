import { useEffect, type ComponentProps, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { LaneTraceViewer } from "@/components/evals/trace-replay/compare/lane-trace-viewer";
import { LiveTraceTimelineEmptyState } from "@/components/evals/live-trace-timeline-empty";
import { PlaygroundCompareLayout } from "../playground-compare-layout";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/components/evals/trace-viewer", () => ({
  TraceViewer: () => <div>Full trace</div>,
}));
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => <div />,
}));
vi.mock("@/components/ui/json-editor", () => ({
  JsonEditor: () => <div />,
  ScrollableJsonView: () => <div />,
}));

type Playback = { onUpdate: (ms: number) => void; stop: ReturnType<typeof vi.fn> };
const playbacks = vi.hoisted((): { list: Playback[] } => ({ list: [] }));
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  animate: (_from: number, _to: number, options: { onUpdate: (ms: number) => void }) => {
    const playback = { onUpdate: options.onUpdate, stop: vi.fn() };
    playbacks.list.push(playback);
    return playback;
  },
}));

type Trace = ComponentProps<typeof LaneTraceViewer>["trace"];
type Lane = { id: string; label: string; status: "ready" | "running"; trace: Trace };

function run(tool: string, startMs: number, endMs: number, totalMs: number, extra: EvalTraceSpan[] = []): Trace {
  return {
    traceVersion: 1,
    messages: [{ role: "user", content: "Draw it" }],
    spans: [
      { id: `${tool}-agent`, name: "Agent", category: "llm", startMs: 0, endMs: totalMs, promptIndex: 0 },
      { id: tool, name: tool, toolName: tool, category: "tool", startMs, endMs, promptIndex: 0 },
      ...extra,
    ],
  };
}

const codex: Lane = { id: "local:codex", label: "Codex", status: "ready", trace: run("codex_draw", 2_000, 4_000, 5_000) };
const copilot: Lane = { id: "local:copilot", label: "Copilot", status: "ready", trace: run("copilot_draw", 6_000, 9_000, 10_000) };

const unmounted = vi.fn();
function Pane({ lane, view }: { lane: Lane; view: "timeline" | "chat" }) {
  useEffect(() => () => unmounted(lane.id), [lane.id]);
  if (!lane.trace) return view === "timeline" ? <LiveTraceTimelineEmptyState testId="empty" /> : null;
  return <LaneTraceViewer trace={lane.trace} forcedViewMode={view} timelinePromptLayout="requests" />;
}

function Compare({ lanes, view = "timeline" }: { lanes: Lane[]; view?: "timeline" | "chat" }) {
  return (
    <PlaygroundCompareLayout
      lanes={lanes}
      selectedLaneId={null}
      onSelectLane={() => {}}
      gridTestId="grid"
      showTrace={view === "timeline"}
    >
      {(renderPanel) => lanes.map((lane) => renderPanel(lane.id, () => <Pane lane={lane} view={view} />))}
    </PlaygroundCompareLayout>
  );
}

const time = () => screen.getByTestId("compare-replay-time").textContent;
const barStates = () => screen.getAllByTestId("compare-trace-bar").map((bar) => bar.getAttribute("data-replay"));

beforeEach(() => {
  playbacks.list.length = 0;
  unmounted.mockClear();
});

describe("compare replay", () => {
  it("moves every agent with one play bar", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    expect(time()).toBe("10.00s / 10.00s");

    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    act(() => playbacks.list[0]!.onUpdate(3_000));
    expect(time()).toBe("3.00s / 10.00s");
    // Codex is drawing while Copilot has not started to.
    expect(barStates()).toEqual(["running", "running", "running", "future"]);
    expect(screen.getByText("Calling codex_draw")).toBeInTheDocument();

    act(() => playbacks.list[0]!.onUpdate(7_000));
    expect(screen.getByText("Done in 5.00s")).toBeInTheDocument();
    expect(screen.getByText("Calling copilot_draw")).toBeInTheDocument();
  });

  it("gives every card the slowest agent's time scale", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    const starts = screen.getAllByTestId("compare-trace-bar").map((bar) => bar.style.left);
    // 2s and 6s into a 10s run; on its own 5s scale Codex would start at 40%.
    expect(starts).toEqual(["0%", "20%", "0%", "60%"]);
  });

  it("steps through both agents' events from the slider", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    const slider = await screen.findByRole("slider", { name: "Replay position" });
    fireEvent.keyDown(slider, { key: "Home" });
    expect(time()).toBe("0.00s / 10.00s");
    const reached: (string | null)[] = [];
    for (let step = 0; step < 4; step += 1) {
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      reached.push(time());
    }
    expect(reached).toEqual(["2.00s / 10.00s", "5.00s / 10.00s", "6.00s / 10.00s", "10.00s / 10.00s"]);
  });

  it("waits until every agent has finished", async () => {
    render(<Compare lanes={[codex, { ...copilot, status: "running" }]} />);
    await screen.findByTestId("compare-replay-bar");
    expect(screen.getByRole("button", { name: "Play replay" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("once every agent finishes");
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("leaves replay when a new message starts a run", async () => {
    const { rerender } = render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    rerender(<Compare lanes={[codex, { ...copilot, status: "running" }]} />);
    expect(playbacks.list[0]!.stop).toHaveBeenCalled();
    expect(barStates().every((state) => state === null)).toBe(true);
  });

  it("says which agent has no trace and replays the others", async () => {
    render(<Compare lanes={[codex, { ...copilot, trace: null }]} />);
    await screen.findByTestId("compare-replay-bar");
    expect(screen.getByTestId("empty")).toHaveTextContent("Send a message to record a trace.");
    expect(time()).toBe("5.00s / 5.00s");
  });

  it("marks an agent that did not get the newest prompt", async () => {
    const second: EvalTraceSpan = { id: "again", name: "Agent", category: "llm", startMs: 60_000, endMs: 63_000, promptIndex: 1 };
    const twice: Lane = {
      ...codex,
      trace: {
        traceVersion: 1,
        messages: [{ role: "user", content: "Draw it" }, { role: "user", content: "Add a title" }],
        spans: [{ id: "first", name: "Agent", category: "llm", startMs: 0, endMs: 5_000, promptIndex: 0 }, second],
      },
    };
    render(<Compare lanes={[twice, copilot]} />);
    await screen.findByText("Copilot didn't run this prompt.");
    expect(time()).toBe("3.00s / 3.00s");
    expect(screen.getByRole("combobox", { name: "Prompt to replay" })).toHaveTextContent("Prompt 2 (latest)");
  });

  it("keeps the panes mounted when the view changes, and the playhead in place", async () => {
    const lanes = [codex, copilot];
    const { rerender } = render(<Compare lanes={lanes} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    act(() => playbacks.list[0]!.onUpdate(3_000));
    rerender(<Compare lanes={lanes} view="chat" />);
    expect(screen.queryByTestId("compare-replay-bar")).toBeNull();
    expect(playbacks.list[0]!.stop).toHaveBeenCalled();
    rerender(<Compare lanes={lanes} />);
    await waitFor(() => expect(time()).toBe("3.00s / 10.00s"));
    expect(screen.getByRole("button", { name: "Play replay" })).toBeInTheDocument();
    expect(unmounted).not.toHaveBeenCalled();
  });

  it("names an MCP tool the same way in every agent's large view", async () => {
    const claude: Lane = { ...codex, trace: run("mcp__Excalidraw_App__create_view", 2_000, 4_000, 5_000) };
    const cli: Lane = { ...copilot, trace: run("Excalidraw--App--create_view", 6_000, 9_000, 10_000) };
    render(<Compare lanes={[claude, cli]} />);
    const opens = await screen.findAllByRole("button", { name: /^Open .* trace$/ });
    for (const open of opens) {
      fireEvent.click(open);
      const dialog = await screen.findByRole("dialog", undefined, { timeout: 10_000 });
      const names = within(dialog).getAllByTestId("trace-row-label-button").map((row) => row.textContent);
      expect(names).toContain("create_view");
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });

  it("shows the ordinary trace when one agent is open", () => {
    render(<Compare lanes={[codex]} />);
    expect(screen.getByText("Full trace")).toBeInTheDocument();
    expect(screen.queryByTestId("compare-replay-bar")).toBeNull();
  });
});

describe("compare replay dialog", () => {
  it("opens at the same moment, switches agent while playing and keeps the playhead on close", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    act(() => playbacks.list[0]!.onUpdate(3_000));

    fireEvent.click(screen.getByRole("button", { name: "Open Codex trace" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare traces" }, { timeout: 10_000 });
    expect(dialog).toHaveTextContent("3.00s / 10.00s");
    expect(within(dialog).getByTestId("compare-dialog-activity")).toHaveTextContent("Codex: Calling codex_draw · 1 tool call");
    // The lanes sit on the trace's own grid, above its rows.
    expect(within(dialog).getAllByTestId("compare-lane-row")).toHaveLength(2);
    expect(within(dialog).getAllByTestId("trace-row").at(-1)).toHaveTextContent("codex_draw");

    fireEvent.click(within(dialog).getByRole("button", { name: /Copilot/ }));
    act(() => playbacks.list[0]!.onUpdate(7_000));
    expect(within(dialog).getByTestId("compare-dialog-activity")).toHaveTextContent("Copilot: Calling copilot_draw");
    expect(playbacks.list).toHaveLength(1);

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(time()).toBe("7.00s / 10.00s");
    expect(playbacks.list[0]!.stop).not.toHaveBeenCalled();
  });

  it("shows a step's details only once it is picked, and keeps them while playing", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByRole("button", { name: "Play replay" }));
    act(() => playbacks.list[0]!.onUpdate(3_000));
    fireEvent.click(screen.getByRole("button", { name: "Open Codex trace" }));
    const dialog = await screen.findByRole("dialog", { name: "Compare traces" }, { timeout: 10_000 });
    expect(within(dialog).queryByTestId("trace-detail-pane")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: /codex_draw/ }));
    expect(within(dialog).getByTestId("trace-detail-pane")).toHaveTextContent("codex_draw");
    // The playhead goes back to a moment before that step.
    act(() => playbacks.list.at(-1)!.onUpdate(500));
    expect(within(dialog).getByTestId("trace-detail-pane")).toHaveTextContent("codex_draw");

    const close = within(dialog).getByRole("button", { name: "Close details" });
    // Themes hide icons inside a trace head, which would leave this button blank.
    expect(close.closest('[data-slot="trace-head"]')).toBeNull();
    fireEvent.click(close);
    expect(within(dialog).queryByTestId("trace-detail-pane")).toBeNull();
    act(() => playbacks.list.at(-1)!.onUpdate(3_500));
    expect(within(dialog).queryByTestId("trace-detail-pane")).toBeNull();
  });

  it("explains the bar colors, with the error color only when a call failed", async () => {
    const failed: EvalTraceSpan = {
      id: "failed", name: "export", toolName: "export", category: "tool", status: "error", startMs: 4_000, endMs: 4_500, promptIndex: 0,
    };
    const { rerender } = render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByRole("button", { name: "Open Codex trace" }));
    const legend = await screen.findByRole("list", { name: "Bar colors" });
    const labels = () => within(legend).getAllByRole("listitem").map((item) => item.textContent);
    expect(labels()).toEqual(["Agent", "Tool call"]);
    rerender(<Compare lanes={[codex, { ...copilot, trace: run("copilot_draw", 6_000, 9_000, 10_000, [failed]) }]} />);
    await waitFor(() => expect(labels()).toEqual(["Agent", "Tool call", "Error"]));
  });

  it("opens from anywhere on the card", async () => {
    render(<Compare lanes={[codex, copilot]} />);
    await screen.findByTestId("compare-replay-bar");
    fireEvent.click(screen.getByText("copilot_draw"));
    const dialog = await screen.findByRole("dialog", { name: "Compare traces" });
    expect(within(dialog).getByRole("button", { name: /Copilot/ })).toHaveAttribute("aria-pressed", "true");
  });
});
