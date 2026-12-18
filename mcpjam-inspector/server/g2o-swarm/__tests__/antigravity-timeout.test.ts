import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_TURN_TIMEOUT_MS,
  CARBON_TRACE_PREVIEW_LIMIT,
  CARBON_TURN_TIMEOUT_MS,
  antigravityTracePreviewLimit,
  antigravityTurnTimeoutMs,
} from "../antigravity-local.js";
import { JUDGE_RESULT_LIMIT } from "../judge.js";
import { redactConnectionPasswords } from "../mcp-util.js";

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

describe("Carbon trace storage", () => {
  it("redacts Postgres passwords but keeps user, host and database", () => {
    expect(
      redactConnectionPasswords(
        '{"uri":"postgresql://neondb_owner:s3cret@ep-winter-credit-beug0zhz.neon.tech/neondb?sslmode=require"}',
      ),
    ).toBe(
      '{"uri":"postgresql://neondb_owner:<redacted>@ep-winter-credit-beug0zhz.neon.tech/neondb?sslmode=require"}',
    );
  });

  it("caps the judge's view of a tool result at 400 characters", () => {
    expect(JUDGE_RESULT_LIMIT).toBe(antigravityTracePreviewLimit("gemini-4-hydrogen"));
  });
});
