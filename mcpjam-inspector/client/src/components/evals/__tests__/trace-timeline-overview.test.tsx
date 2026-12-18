import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { TraceTimeline } from "../trace-timeline";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => true,
}));
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizablePanel: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizableHandle: () => <div />,
}));

const spans: EvalTraceSpan[] = [
  {
    id: "step-0",
    name: "Step 1",
    category: "step",
    startMs: 0,
    endMs: 1000,
    stepIndex: 0,
  },
  {
    id: "tool-0",
    parentId: "step-0",
    name: "search",
    category: "tool",
    startMs: 100,
    endMs: 600,
    stepIndex: 0,
    toolName: "search",
  },
];

const user = userEvent.setup();

afterEach(cleanup);

function firstRow() {
  return screen.getAllByTestId("trace-row")[0]!;
}

describe("TraceTimeline overviewOnly", () => {
  it("shows the detail pane and hover card without it", async () => {
    render(<TraceTimeline recordedSpans={spans} transcriptMessages={[]} />);
    expect(screen.getByTestId("trace-detail-pane")).toBeInTheDocument();
    await user.hover(firstRow());
    expect(
      await screen.findByTestId("trace-row-hover-card"),
    ).toBeInTheDocument();
  });

  it("shows only the rows: no detail pane, even after a click", async () => {
    render(
      <TraceTimeline
        recordedSpans={spans}
        transcriptMessages={[]}
        overviewOnly
      />,
    );
    expect(screen.getAllByTestId("trace-row").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("trace-detail-pane")).toBeNull();
    await user.click(within(firstRow()).getByTestId("trace-row-label-button"));
    expect(screen.queryByTestId("trace-detail-pane")).toBeNull();
  });

  it("shows no hover card", async () => {
    render(
      <TraceTimeline
        recordedSpans={spans}
        transcriptMessages={[]}
        overviewOnly
      />,
    );
    await user.hover(firstRow());
    expect(screen.queryByTestId("trace-row-hover-card")).toBeNull();
  });
});
