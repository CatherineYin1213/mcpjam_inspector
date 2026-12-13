import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReplayWaterfallBar } from "../replay-waterfall-bar";

const BAR = "trace-waterfall-bar-llm";

function renderBar(replayState: "done" | "running" | "future", filledFraction = 0.5) {
  render(
    <ReplayWaterfallBar
      testId="bar"
      barClassName={BAR}
      leftPercent={10}
      widthPercent={50}
      replayState={replayState}
      filledFraction={filledFraction}
    />,
  );
  return screen.getByTestId("bar");
}

describe("ReplayWaterfallBar", () => {
  // Skins size bars by their bar class, so the outline needs it too, or a
  // skin's shorter bar leaves the fill smaller than its outline.
  it("sizes a dashed outline like the bar and hides the bar's colour", () => {
    const outline = renderBar("future");
    expect(outline).toHaveClass(BAR, "border-dashed");
    expect(outline.style.background).toBe("none");
  });

  it("fills a running bar's outline edge to edge up to the playhead", () => {
    const outline = renderBar("running", 0.25);
    expect(outline).toHaveClass(BAR, "border-dashed");
    const fill = outline.firstElementChild as HTMLElement;
    expect(fill).toHaveClass(BAR, "-inset-px");
    expect(fill.style.width).toBe("calc(25% + 2px)");
  });

  it("draws a finished bar as the plain bar", () => {
    const bar = renderBar("done");
    expect(bar).toHaveClass(BAR);
    expect(bar).not.toHaveClass("border-dashed");
    expect(bar.style.background).toBe("");
  });
});
