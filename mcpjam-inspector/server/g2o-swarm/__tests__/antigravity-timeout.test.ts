import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_TURN_TIMEOUT_MS,
  CARBON_TRACE_PREVIEW_LIMIT,
  antigravityTracePreviewLimit,
} from "../antigravity-local.js";
import {
  BENCH_MCP_REQUEST_TIMEOUT_MS,
  BenchMcpClientManager,
} from "../environments/bench-mcp-client.js";
import { JUDGE_RESULT_LIMIT } from "../judge.js";
import { redactConnectionPasswords } from "../mcp-util.js";

describe("Antigravity timeouts", () => {
  it("gives a turn far more time than a finished trial needs", () => {
    // #149's slowest finished Carbon trial took 530 s; 600 s still timed out three.
    expect(ANTIGRAVITY_TURN_TIMEOUT_MS).toBe(1_200_000);
  });

  it("lets one MCP request run past the SDK's 60 s default", () => {
    expect(BENCH_MCP_REQUEST_TIMEOUT_MS).toBe(300_000);
    expect(BENCH_MCP_REQUEST_TIMEOUT_MS).toBeLessThan(ANTIGRAVITY_TURN_TIMEOUT_MS);
    expect(Reflect.get(new BenchMcpClientManager({}), "defaultTimeout")).toBe(BENCH_MCP_REQUEST_TIMEOUT_MS);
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
