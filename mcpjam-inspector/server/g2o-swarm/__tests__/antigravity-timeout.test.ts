import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_TURN_TIMEOUT_MS,
  CARBON_TRACE_PREVIEW_LIMIT,
  CARBON_TURN_TIMEOUT_MS,
  antigravityTracePreviewLimit,
  antigravityTurnTimeoutMs,
} from "../antigravity-local.js";

describe("Gemini 4 Carbon turn budget", () => {
  it("keeps Hydrogen and Neon at 180s and gives Carbon 600s", () => {
    expect(antigravityTurnTimeoutMs("gemini-4-hydrogen")).toBe(ANTIGRAVITY_TURN_TIMEOUT_MS);
    expect(antigravityTurnTimeoutMs("gemini-4-neon")).toBe(180_000);
    expect(antigravityTurnTimeoutMs("gemini-4-carbon")).toBe(CARBON_TURN_TIMEOUT_MS);
    expect(antigravityTurnTimeoutMs("google/gemini-4-carbon")).toBe(600_000);
    expect(CARBON_TURN_TIMEOUT_MS).toBeGreaterThan(ANTIGRAVITY_TURN_TIMEOUT_MS);
  });

  it("keeps a longer tool result for Carbon verification", () => {
    expect(antigravityTracePreviewLimit("gemini-4-hydrogen")).toBe(400);
    expect(antigravityTracePreviewLimit("gemini-4-neon")).toBe(400);
    expect(antigravityTracePreviewLimit("gemini-4-carbon")).toBe(CARBON_TRACE_PREVIEW_LIMIT);
  });
});
