import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { TraceTimeline } from "../../trace-timeline";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizablePanel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ResizableHandle: () => <div />,
}));

vi.mock("@/components/ui/json-editor", () => ({
  JsonEditor: () => <div />,
  ScrollableJsonView: () => <div />,
}));

const spans: EvalTraceSpan[] = [
  { id: "llm-1", name: "LLM", category: "llm", startMs: 40, endMs: 1820, inputTokens: 412, outputTokens: 38, promptIndex: 0 },
  { id: "tool-1", name: "get_forecast", category: "tool", startMs: 1820, endMs: 2600, toolName: "get_forecast", toolCallId: "tc-1", promptIndex: 0 },
  { id: "llm-2", name: "LLM", category: "llm", startMs: 2600, endMs: 4550, totalTokens: 629, promptIndex: 0 },
];

function renderTimeline(replay = true) {
  return render(<TraceTimeline recordedSpans={spans} replay={replay} />);
}

function barStates() {
  return screen
    .getAllByTestId("trace-row")
    .map((row) => within(row).getByTestId(/^trace-row-bar(-error)?$/).getAttribute("data-replay"));
}

describe("TraceTimeline replay", () => {
  it("is off unless the host asks for it", () => {
    renderTimeline(false);
    expect(screen.queryByRole("button", { name: "Play replay" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Replay position" })).toBeNull();
  });

  it("shows the whole run until replay starts", () => {
    renderTimeline();
    expect(screen.getByRole("button", { name: "Play replay" })).toBeInTheDocument();
    expect(barStates().every((state) => state === null)).toBe(true);
    expect(screen.queryByRole("button", { name: "Exit replay" })).toBeNull();
  });

  it("steps to the next event and greys out what has not happened yet", () => {
    renderTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));

    const slider = screen.getByRole("slider", { name: "Replay position" });
    expect(slider).toHaveAttribute("aria-valuenow", "1820");
    expect(screen.getByTestId("trace-replay-time")).toHaveTextContent("1.82s / 4.55s");
    // Prompt row, first model call, the tool and the second model call.
    expect(barStates()).toEqual(["running", "done", "running", "future"]);
    expect(screen.getByTestId("trace-replay-stats")).toHaveTextContent("Event 2 of 3 · 1 tool call");
    expect(screen.getByTestId("trace-replay-bar")).not.toHaveTextContent(/tokens/);
    expect(screen.getByTestId("trace-replay-now")).toHaveTextContent("Calling get_forecast");
  });

  it("follows the playhead in the detail pane", () => {
    renderTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    const selected = screen
      .getAllByTestId("trace-row")
      .find((row) => row.getAttribute("data-state") === "selected");
    expect(selected).toHaveTextContent("get_forecast");
  });

  it("moves the playhead from the time axis with the keyboard", () => {
    renderTimeline();
    const slider = screen.getByRole("slider", { name: "Replay position" });
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuenow", "40");
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveAttribute("aria-valuenow", "4550");
    expect(screen.getByTestId("trace-replay-now")).toHaveTextContent("Run finished");
    expect(screen.getByTestId("trace-replay-stats")).toHaveTextContent("Event 3 of 3 · 1 tool call");
  });

  it("seeks where the time axis is pressed", () => {
    renderTimeline();
    const slider = screen.getByRole("slider", { name: "Replay position" });
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue(
      { left: 100, width: 400, top: 0, height: 24, right: 500, bottom: 24, x: 100, y: 0, toJSON: () => ({}) },
    );
    fireEvent.pointerDown(slider, { clientX: 300, pointerId: 1 });
    // Half of a 4.55s axis.
    expect(slider).toHaveAttribute("aria-valuenow", "2275");
  });

  it("starts at 2x and switches speed", () => {
    renderTimeline();
    const initial = screen.getByRole("radio", { name: "2×" });
    expect(initial).toHaveAttribute("aria-checked", "true");
    const faster = screen.getByRole("radio", { name: "4×" });
    fireEvent.click(faster);
    expect(faster).toHaveAttribute("aria-checked", "true");
    expect(initial).toHaveAttribute("aria-checked", "false");
  });

  it("moves the playhead to a row's start when the row is clicked", () => {
    renderTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    const toolRow = screen.getAllByTestId("trace-row").find((row) => row.textContent?.includes("get_forecast"));
    fireEvent.click(toolRow!);
    expect(screen.getByRole("slider", { name: "Replay position" })).toHaveAttribute("aria-valuenow", "1820");
  });

  it("leaves replay, shows the whole run again and keeps the row it reached", () => {
    renderTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    fireEvent.click(screen.getByRole("button", { name: "Next event" }));
    fireEvent.click(screen.getByRole("button", { name: "Exit replay" }));
    expect(barStates().every((state) => state === null)).toBe(true);
    expect(screen.queryByRole("button", { name: "Exit replay" })).toBeNull();
    const selected = screen
      .getAllByTestId("trace-row")
      .find((row) => row.getAttribute("data-state") === "selected");
    expect(selected).toHaveTextContent("get_forecast");
  });
});
