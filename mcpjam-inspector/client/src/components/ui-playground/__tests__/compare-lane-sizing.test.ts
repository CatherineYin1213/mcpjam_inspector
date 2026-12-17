import { describe, expect, it } from "vitest";
import {
  fitLaneWidths,
  moveLaneEdge,
  sharesFromWidths,
} from "../compare-lane-sizing";

const sum = (widths: number[]) => widths.reduce((total, w) => total + w, 0);

describe("compare lane sizing", () => {
  it("starts equal and keeps a dragged split when the row grows", () => {
    expect(fitLaneWidths(["a", "b", "c"], {}, 1200, 272)).toEqual([
      400, 400, 400,
    ]);
    const shares = sharesFromWidths(["a", "b", "c"], [600, 300, 300]);
    expect(fitLaneWidths(["a", "b", "c"], shares, 2400, 272)).toEqual([
      1200, 600, 600,
    ]);
  });

  it("holds narrow lanes at the minimum when the row shrinks", () => {
    const shares = sharesFromWidths(["a", "b", "c"], [656, 272, 272]);
    const widths = fitLaneWidths(["a", "b", "c"], shares, 900, 272);
    expect(widths.map(Math.round)).toEqual([356, 272, 272]);
    expect(sum(widths)).toBeCloseTo(900);
  });

  it("gives every lane the minimum when there is no room to spare", () => {
    const shares = sharesFromWidths(["a", "b"], [800, 400]);
    expect(fitLaneWidths(["a", "b"], shares, 688, 344)).toEqual([344, 344]);
  });

  it("changes only the two lanes beside the edge and stops at the minimum", () => {
    expect(moveLaneEdge([400, 400, 400], 0, 50, 272)).toEqual([450, 350, 400]);
    expect(moveLaneEdge([400, 400, 400], 1, -999, 272)).toEqual([
      400, 272, 528,
    ]);
  });

  it("shares out a closed lane's room in proportion", () => {
    const shares = sharesFromWidths(["a", "b", "c"], [600, 300, 300]);
    expect(fitLaneWidths(["a", "b"], shares, 1200, 344)).toEqual([800, 400]);
  });
});
