/**
 * Runs the real `claude-agent-acp` with your own Claude login, on Haiku, so it
 * spends a few cents of subscription use. Off unless asked for:
 *
 *   MCPJAM_LIVE_AGENT_TESTS=1 npm run test -w @mcpjam/inspector -- claude-headless.live
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHeadlessTask } from "../headless-run.js";
import { createAgentSessionRuntime, type AgentSessionRuntime } from "../runtime.js";

describe.skipIf(!process.env.MCPJAM_LIVE_AGENT_TESTS)("Claude Code, headless, live", () => {
  let dir: string;
  let runtime: AgentSessionRuntime;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mcpjam-claude-live-"));
    runtime = await createAgentSessionRuntime(join(dir, "sessions.sqlite"));
  });

  afterAll(async () => {
    await runtime.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("pins its settings, logs an approved permission and records the turn's tokens", async () => {
    const result = await runHeadlessTask(runtime.manager, {
      cli: "claude-code",
      cwd: dir,
      prompts: ["Create a file named note.txt containing the word hello, then reply done."],
      config: [
        { id: "mode", value: "default" },
        { id: "model", value: "haiku" },
        { id: "effort", value: "low" },
      ],
      permissionPolicy: "approve",
      timeoutMs: 120_000,
    });

    expect(result.outcome).toBe("completed");
    expect(readFileSync(join(dir, "note.txt"), "utf8")).toContain("hello");
    expect(result.summary.permissions.requested).toBeGreaterThan(0);
    expect(result.summary.permissions.allowed).toBe(result.summary.permissions.requested);
    expect(result.summary.models).toContain("claude-haiku-5-5");
    expect(result.summary.tokens.totalTokens).toBeGreaterThan(0);

    const config = result.events.filter((event) => event.type === "session_config").at(-1);
    const settings = config?.type === "session_config" ? config.options : [];
    expect(settings.map((o) => [o.id, o.currentValue])).toEqual(
      expect.arrayContaining([
        ["model", "haiku"],
        ["effort", "low"],
        ["mode", "default"],
      ]),
    );
  }, 150_000);
});
