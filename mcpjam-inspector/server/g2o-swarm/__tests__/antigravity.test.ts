import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod/v4";
import type {
  AgentApprovalOutcome,
  AgentStopReason,
} from "../../../shared/agent-session-trace.js";
import type {
  AgentConnection,
  AgentConnectionFactory,
  AgentConnectionRequest,
} from "../../utils/agent-sessions/agent-connection.js";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  checkAntigravity,
  isBenchmarkPermissionAllowed,
  openAntigravitySession,
  startG2OMcpBridge,
} from "../antigravity.js";
import { codexTools } from "../codex-tools.js";
import {
  askJson,
  isLocalAntigravityLlmMode,
  modelFor,
  modelSetupProblem,
  outputBudget,
} from "../llm.js";
import type { ToolCallRecord } from "../types.js";

function makeEchoTool() {
  return {
    g2o_add: tool({
      description: "Add two numbers and record a key",
      inputSchema: z.object({ a: z.number(), b: z.number() }),
      execute: async ({ a, b }) => ({ sum: a + b, key: `SUM-${a + b}` }),
    }),
  };
}

describe("G2O Antigravity MCP bridge and permissions", () => {
  it("enforces Bearer auth, method checks, and serves wrapped MCP tools", async () => {
    const calls: ToolCallRecord[] = [];
    const wrapped = await codexTools({
      tools: makeEchoTool(),
      writtenKeys: (_name, _args, output) => {
        const key = (output as { key?: string } | null)?.key;
        return key ? [key] : [];
      },
      calls,
      maxSteps: 5,
    });
    const bridge = await startG2OMcpBridge(wrapped);
    try {
      const noAuth = await fetch(bridge.url, { method: "POST" });
      expect(noAuth.status).toBe(401);

      const badPath = await fetch(bridge.url.replace("/mcp", "/other"), {
        method: "POST",
        headers: { Authorization: `Bearer ${bridge.token}` },
      });
      expect(badPath.status).toBe(404);

      const getMethod = await fetch(bridge.url, {
        method: "GET",
        headers: { Authorization: `Bearer ${bridge.token}` },
      });
      expect(getMethod.status).toBe(405);

      const listRes = await fetch(bridge.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bridge.token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      });
      expect(listRes.status).toBe(200);
      const listBody = await listRes.text();
      expect(listBody).toContain("g2o_add");

      wrapped.begin(new AbortController().signal, []);
      const callRes = await fetch(bridge.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bridge.token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "g2o_add", arguments: { a: 17, b: 25 } },
        }),
      });
      expect(callRes.status).toBe(200);
      const callBody = await callRes.text();
      expect(callBody).toContain("42");
      await wrapped.end();

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        name: "g2o_add",
        ok: true,
        wroteKeys: ["SUM-42"],
      });
    } finally {
      await bridge.close();
    }
  });

  it("approves only g2o_bench MCP permission requests", () => {
    expect(
      isBenchmarkPermissionAllowed(
        {
          type: "permission_request",
          requestId: "r1",
          toolCallId: "t1",
          title: "MCP Tool g2o_add",
          options: [],
        },
        {
          title: "MCP Tool g2o_add",
          rawInput: { ServerName: "g2o_bench", ToolName: "g2o_add", Arguments: {} },
        },
      ),
    ).toBe(true);
    expect(
      isBenchmarkPermissionAllowed(
        {
          type: "permission_request",
          requestId: "r2",
          toolCallId: "t2",
          title: "Run rm -rf /tmp/foo",
          options: [],
        },
        { toolName: "bash", title: "Run rm -rf /tmp/foo" },
      ),
    ).toBe(false);
  });
});

describe("G2O Antigravity preflight and session", () => {
  it("fails preflight when agy is missing, model probe returns empty, or model is unlisted", async () => {
    const signal = new AbortController().signal;
    await expect(
      checkAntigravity(ANTIGRAVITY_DEFAULT_MODEL, signal, {
        listModels: async () => ({
          installed: false,
          installHint: "Install Antigravity CLI",
          currentValue: null,
          options: [],
        }),
      }),
    ).rejects.toThrow("not installed");

    await expect(
      checkAntigravity(ANTIGRAVITY_DEFAULT_MODEL, signal, {
        listModels: async () => ({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: null,
          options: [],
        }),
      }),
    ).rejects.toThrow("Could not list models");

    await expect(
      checkAntigravity("gemini-unknown", signal, {
        listModels: async () => ({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: "gemini-4-neon",
          options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
        }),
      }),
    ).rejects.toThrow("does not list gemini-unknown");

    await expect(
      checkAntigravity("gemini-4-neon", signal, {
        listModels: async () => ({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: "gemini-4-neon",
          options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it("opens one ACP session, configures Gemini + thought_level, filters permissions, and executes MCP tools", async () => {
    const calls: ToolCallRecord[] = [];
    const configs: Array<[string, string | boolean]> = [];
    const decisions: Array<[string, AgentApprovalOutcome]> = [];
    const prompts: string[] = [];
    let closed = false;

    const connect: AgentConnectionFactory = (request: AgentConnectionRequest): AgentConnection => {
      let mcpUrl = "";
      let authHeader = "";
      return {
        async start({ mcpServers }) {
          const bench = mcpServers[0];
          expect(bench?.type).toBe("http");
          if (bench && bench.type === "http") {
            mcpUrl = bench.url;
            authHeader = bench.headers?.find((h) => h.name === "Authorization")?.value ?? "";
          }
          request.onEvent({
            type: "session_config",
            options: [
              {
                id: "model",
                name: "Model",
                type: "select",
                currentValue: "gemini-4-neon",
                options: [
                  { value: "gemini-4-neon", name: "Gemini 4 Neon" },
                  { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
                ],
              },
              {
                id: "thought_level",
                name: "Thought level",
                type: "select",
                currentValue: "high",
                options: [
                  { value: "low", name: "Low" },
                  { value: "medium", name: "Medium" },
                  { value: "high", name: "High" },
                ],
              },
            ],
          });
        },
        async setConfigOption(id, value) {
          configs.push([id, value]);
        },
        respondToPermission(requestId, outcome) {
          decisions.push([requestId, outcome]);
          return true;
        },
        async prompt(text): Promise<AgentStopReason> {
          prompts.push(text);
          if (prompts.length === 1) {
            request.onEvent({
              type: "tool_call",
              toolCallId: "tc-1",
              toolName: "mcp__g2o_bench__g2o_add",
              title: "Call g2o_bench/g2o_add",
            });
            request.onEvent({
              type: "permission_request",
              requestId: "perm-bench",
              toolCallId: "tc-1",
              title: "Call g2o_bench/g2o_add",
              options: [
                { optionId: "allow", name: "Allow", kind: "allow_once" },
                { optionId: "deny", name: "Deny", kind: "reject_once" },
              ],
            });
            request.onEvent({
              type: "tool_call",
              toolCallId: "tc-2",
              toolName: "bash",
              title: "Run shell command",
            });
            request.onEvent({
              type: "permission_request",
              requestId: "perm-shell",
              toolCallId: "tc-2",
              title: "Run shell command",
              options: [
                { optionId: "allow", name: "Allow", kind: "allow_once" },
                { optionId: "deny", name: "Deny", kind: "reject_once" },
              ],
            });
            const res = await fetch(mcpUrl, {
              method: "POST",
              headers: {
                Authorization: authHeader,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: { name: "g2o_add", arguments: { a: 4, b: 6 } },
              }),
            });
            expect(res.status).toBe(200);
            request.onEvent({ type: "agent_message_chunk", text: "The sum is 10." });
            request.onEvent({ type: "turn_usage", inputTokens: 100, outputTokens: 20 });
          } else {
            request.onEvent({ type: "agent_message_chunk", text: "Confirmed: 10." });
            request.onEvent({ type: "turn_usage", inputTokens: 50, outputTokens: 10 });
          }
          return "end_turn";
        },
        async cancel() {},
        async close() {
          closed = true;
        },
      };
    };

    const session = await openAntigravitySession({
      model: "gemini-4-hydrogen",
      thoughtLevel: "medium",
      systemPrompt: "You are a benchmark assistant.",
      tools: makeEchoTool(),
      writtenKeys: (_name, _args, output) => {
        const key = (output as { key?: string } | null)?.key;
        return key ? [key] : [];
      },
      calls,
      maxSteps: 10,
      signal: new AbortController().signal,
      connect,
    });

    try {
      expect(configs).toEqual([
        ["model", "gemini-4-hydrogen"],
        ["thought_level", "medium"],
      ]);

      const first = await session.turn("Add 4 and 6.", []);
      expect(first).toEqual({
        text: "The sum is 10.",
        usage: { inputTokens: 100, outputTokens: 20 },
      });
      expect(prompts[0]).toContain("You are a benchmark assistant.");
      expect(prompts[0]).toContain("Add 4 and 6.");
      expect(decisions).toEqual([
        ["perm-bench", { outcome: "selected", optionId: "allow" }],
        ["perm-shell", { outcome: "selected", optionId: "deny" }],
      ]);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.wroteKeys).toEqual(["SUM-10"]);

      const second = await session.turn("Are you sure?", []);
      expect(second).toEqual({
        text: "Confirmed: 10.",
        usage: { inputTokens: 50, outputTokens: 10 },
      });
      expect(prompts[1]).toBe("Are you sure?");
    } finally {
      await session.close();
      expect(closed).toBe(true);
    }
  });

  it("skips thought_level config when unsupported by the ACP session or model", async () => {
    const configs: Array<[string, string | boolean]> = [];
    const connect: AgentConnectionFactory = (request: AgentConnectionRequest): AgentConnection => ({
      async start() {
        request.onEvent({
          type: "session_config",
          options: [
            {
              id: "model",
              name: "Model",
              type: "select",
              currentValue: "gemini-4-neon",
              options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
            },
          ],
        });
      },
      async setConfigOption(id, value) {
        configs.push([id, value]);
      },
      respondToPermission() {
        return true;
      },
      async prompt(): Promise<AgentStopReason> {
        return "end_turn";
      },
      async cancel() {},
      async close() {},
    });

    const session = await openAntigravitySession({
      model: "gemini-4-neon",
      thoughtLevel: "high",
      systemPrompt: "You are a benchmark assistant.",
      tools: makeEchoTool(),
      writtenKeys: () => [],
      calls: [],
      maxSteps: 5,
      signal: new AbortController().signal,
      connect,
    });
    try {
      expect(configs).toEqual([["model", "gemini-4-neon"]]);
    } finally {
      await session.close();
    }
  });

  it("refuses a thought level the session offers other values for", async () => {
    const connect: AgentConnectionFactory = (request: AgentConnectionRequest): AgentConnection => ({
      async start() {
        request.onEvent({
          type: "session_config",
          options: [
            {
              id: "thought_level",
              name: "Thought level",
              type: "select",
              currentValue: "low",
              options: [
                { value: "low", name: "Low" },
                { value: "high", name: "High" },
              ],
            },
          ],
        });
      },
      async setConfigOption() {},
      respondToPermission() {
        return true;
      },
      async prompt(): Promise<AgentStopReason> {
        return "end_turn";
      },
      async cancel() {},
      async close() {},
    });

    await expect(
      openAntigravitySession({
        model: "gemini-4-neon",
        thoughtLevel: "medium",
        systemPrompt: "You are a benchmark assistant.",
        tools: makeEchoTool(),
        writtenKeys: () => [],
        calls: [],
        maxSteps: 5,
        signal: new AbortController().signal,
        connect,
      }),
    ).rejects.toThrow(/offers low, high thought levels for gemini-4-neon, not medium/);
  });
});

describe("G2O LLM Gemini API support", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("accepts GEMINI_API_KEY for setup, expands output budget, and builds Google models", () => {
    vi.stubEnv("G2O_SWARM_BASE_URL", "");
    vi.stubEnv("G2O_SWARM_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");

    expect(modelSetupProblem()).toBeNull();
    expect(outputBudget(800)).toBe(8192);
    const model = modelFor("google/gemini-2.5-flash");
    expect(model.modelId).toBe("gemini-2.5-flash");
  });

  it.skipIf(process.platform === "win32")(
    "routes askJson through local agy CLI when no API keys are set",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mcpjam-fake-agy-"));
      const fakeAgy = join(dir, "agy");
      writeFileSync(
        fakeAgy,
        `#!/bin/sh
echo '{"status":"SUCCESS","response":"{\\"action\\":\\"end\\",\\"message\\":\\"Thanks!\\",\\"selfReport\\":\\"satisfied\\"}","usage":{"input_tokens":120,"output_tokens":18}}'
`,
      );
      chmodSync(fakeAgy, 0o755);
      vi.stubEnv("G2O_SWARM_BASE_URL", "");
      vi.stubEnv("G2O_SWARM_API_KEY", "");
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      vi.stubEnv("GEMINI_API_KEY", "");
      vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
      vi.stubEnv("G2O_AGY_BIN", fakeAgy);

      try {
        expect(isLocalAntigravityLlmMode()).toBe(true);
        expect(modelSetupProblem()).toBeNull();
        expect(() => modelFor("gemini-4-neon")).toThrow(/Choose Antigravity/);

        const result = await askJson({
          model: "gemini-4-hydrogen",
          system: "Simulate a user.",
          prompt: "Respond in JSON.",
        });
        expect(result).toEqual({
          value: { action: "end", message: "Thanks!", selfReport: "satisfied" },
          inputTokens: 120,
          outputTokens: 18,
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe.runIf(process.env.G2O_LIVE_SMOKE === "1")(
  "G2O Antigravity lightweight live smoke",
  () => {
    it(
      "executes 1 single-turn deterministic authored-drawio task in-process with cross-process lockfile",
      async () => {
        const runsDir = mkdtempSync(join(tmpdir(), "g2o-smoke-runs-"));
        const lockDir = mkdtempSync(join(tmpdir(), "g2o-smoke-locks-"));
        vi.stubEnv("G2O_SWARM_RUNS_DIR", runsDir);
        vi.stubEnv("G2O_SWARM_LOCK_DIR", lockDir);
        vi.stubEnv(
          "G2O_BENCH_DIR",
          fileURLToPath(new URL("../../../../examples/evals/g2o-bench", import.meta.url)),
        );
        vi.stubEnv("ANTHROPIC_API_KEY", "");
        vi.stubEnv("GEMINI_API_KEY", "");
        vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
        vi.stubEnv("G2O_SWARM_BASE_URL", "");
        vi.stubEnv("G2O_SWARM_API_KEY", "");

        try {
          const suiteId = process.env.G2O_LIVE_SMOKE_SUITE?.trim() || "web-search-exa";
          const goalId =
            process.env.G2O_LIVE_SMOKE_GOAL?.trim() ||
            (suiteId === "authored-drawio" ? "g2o-visual-login-decision" : "simpleqa-0197");
          const lockId = suiteId === "authored-drawio" ? "drawio" : "exa";
          const { startRun } = await import("../runner.js");
          const run = startRun({
            suite: suiteId,
            goalIds: [goalId],
            harness: "antigravity",
            agentModel: "gemini-4-hydrogen",
            thoughtLevel: "low",
            maxPersonaTurns: 0,
            maxAgentSteps: 4,
            skipJudgeAndClassifier: true,
          });
          let sawLock = false;
          const lockFile = join(lockDir, `${lockId}.lock`);
          while (run.status === "running") {
            sawLock ||= existsSync(lockFile);
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          expect(run.error ?? null).toBeNull();
          expect(run.status).toBe("done");
          expect(sawLock).toBe(true);
          expect(existsSync(lockFile)).toBe(false);
          expect(run.sessions[0]?.toolCalls.length).toBeGreaterThanOrEqual(1);
          expect(run.report?.metrics.judgePassRate).toBeNull();
        } finally {
          vi.unstubAllEnvs();
          rmSync(runsDir, { recursive: true, force: true });
          rmSync(lockDir, { recursive: true, force: true });
        }
      },
      120_000,
    );
  },
);
