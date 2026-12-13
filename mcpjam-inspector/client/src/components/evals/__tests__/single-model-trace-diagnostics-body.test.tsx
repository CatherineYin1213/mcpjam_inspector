import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SingleModelTraceDiagnosticsBody } from "../single-model-trace-diagnostics-body";

const traceViewerProps = vi.fn();

vi.mock("@/components/evals/trace-viewer", () => ({
  TraceViewer: (props: Record<string, unknown>) => {
    traceViewerProps(props);
    return null;
  },
}));

describe("SingleModelTraceDiagnosticsBody", () => {
  it("turns on replay for the Playground's trace timeline", () => {
    render(
      <SingleModelTraceDiagnosticsBody
        trace={[]}
        activeTraceViewMode="timeline"
        isThreadEmpty={false}
        showLiveTracePending={false}
        rawEmptyTestId="raw-empty"
        timelineEmptyTestId="timeline-empty"
      />,
    );
    expect(traceViewerProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ forcedViewMode: "timeline", traceReplay: true }),
    );
  });
});
