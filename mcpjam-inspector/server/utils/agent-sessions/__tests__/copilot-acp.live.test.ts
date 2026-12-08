import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTraceEvent } from "../../../../shared/agent-session-trace.js";
import { resolveAgentCli } from "../agent-registry.js";
import { createAgentSessionRuntime } from "../runtime.js";

/**
 * Opt-in live integration test against the user's locally installed
 * `copilot --acp` binary. Skipped in CI unless `MCPJAM_LIVE_COPILOT=1`.
 *
 * Run locally:
 *   MCPJAM_LIVE_COPILOT=1 npx vitest run server/utils/agent-sessions/__tests__/copilot-acp.live.test.ts
 */
const RUN_LIVE = process.env.MCPJAM_LIVE_COPILOT === "1";

describe.skipIf(!RUN_LIVE)("live copilot --acp integration", () => {
  it("starts copilot --acp, reads configOptions & slash commands, updates mode live, and shuts down cleanly", async () => {
    const resolved = resolveAgentCli("copilot");
    expect(resolved?.executable).toBeTruthy();

    const dir = mkdtempSync(join(tmpdir(), "copilot-live-test-"));
    const runtime = await createAgentSessionRuntime(join(dir, "sessions.sqlite"));
    const seen: AgentTraceEvent[] = [];

    try {
      const cwd = runtime.manager.defaultWorkingDirectory("live-copilot-test");
      const { session, started } = runtime.manager.createSession({
        projectId: "live-copilot-test",
        cli: "copilot",
        cwd,
      });
      const sub = runtime.manager.subscribe(
        session.id,
        "live-copilot-test",
        0,
        (event) => {
          seen.push(event);
        },
      );
      await started;

      expect(runtime.manager.getSession(session.id)?.state).toBe("running");

      const configEvent = seen.find((event) => event.type === "session_config");
      expect(configEvent?.type).toBe("session_config");
      if (configEvent?.type === "session_config") {
        expect(configEvent.options.some((opt) => opt.id === "mode")).toBe(true);
        expect(configEvent.options.some((opt) => opt.id === "allow_all")).toBe(
          true,
        );
      }

      const planMode =
        "https://agentclientprotocol.com/protocol/session-modes#plan";
      await runtime.manager.setConfigOption(session.id, "mode", planMode);
      const updatedConfig = [...seen]
        .reverse()
        .find((event) => event.type === "session_config");
      expect(updatedConfig?.type).toBe("session_config");
      if (updatedConfig?.type === "session_config") {
        expect(
          updatedConfig.options.find((opt) => opt.id === "mode")?.currentValue,
        ).toBe(planMode);
      }

      await runtime.manager.stop(session.id);
      expect(runtime.manager.getSession(session.id)?.state).toBe("stopped");
      sub.unsubscribe();
    } finally {
      await runtime.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
