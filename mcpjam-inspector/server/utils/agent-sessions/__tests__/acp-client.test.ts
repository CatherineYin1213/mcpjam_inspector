import { describe, expect, it } from "vitest";
import type { AgentTraceEventBody } from "../../../../shared/agent-session-trace.js";
import { AcpClient, AgentConfigError } from "../acp-client.js";
import {
  ALLOW_DENY,
  aborted,
  inMemoryStreamPair,
  serveFakeAgent,
  type FakeTurn,
} from "./helpers/fake-acp-agent.js";

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function setup(
  onPrompt: (turn: FakeTurn) => ReturnType<Parameters<typeof serveFakeAgent>[1]>,
  options: Parameters<typeof serveFakeAgent>[2] = {},
) {
  const pair = inMemoryStreamPair();
  const agentState = serveFakeAgent(pair.agent, onPrompt, options);
  const events: AgentTraceEventBody[] = [];
  let ids = 0;
  const client = new AcpClient({
    stream: pair.client,
    onEvent: (event) => events.push(event),
    newRequestId: () => `perm-${++ids}`,
  });
  return { client, events, agentState };
}

describe("AcpClient", () => {
  it.each(["resume", "load"] as const)("restores with %s without duplicating history or creating a new thread", async (restore) => {
    const { client, agentState, events } = setup(async (turn) => {
      await turn.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "continued" } });
      return "end_turn";
    }, { restore });
    await client.start({ cwd: "/work", mcpServers: [], resumeSessionId: "agent-session-1" });
    expect(agentState.restoredSessions).toEqual(["agent-session-1"]);
    expect(agentState.newSessions).toEqual([]);
    expect(events).toEqual([]);
    await client.prompt("continue");
    expect(events).toEqual([{ type: "agent_message_chunk", text: "continued" }]);
    client.close();
  });

  it("does not replace an unsupported restore with a fresh session", async () => {
    const { client, agentState } = setup(async () => "end_turn");
    await expect(client.start({ cwd: "/work", mcpServers: [], resumeSessionId: "saved" })).rejects.toThrow("does not support");
    expect(agentState.newSessions).toEqual([]);
    client.close();
  });

  it.each(["resume", "load"] as const)(
    "restores model and legacy mode controls through %s",
    async (restore) => {
      const { client, events, agentState } = setup(async () => "end_turn", {
        restore,
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            category: "model",
            currentValue: "haiku",
            options: [
              { value: "haiku", name: "Haiku" },
              { value: "sonnet", name: "Sonnet" },
            ],
          },
        ],
        modes: {
          currentModeId: "default",
          availableModes: [
            { id: "default", name: "Manual" },
            { id: "plan", name: "Plan" },
          ],
        },
      });
      try {
        await client.start({
          cwd: "/work",
          mcpServers: [],
          resumeSessionId: "agent-session-1",
        });
        expect(events).toEqual([
          expect.objectContaining({ type: "session_config" }),
        ]);
        await client.setConfigOption("model", "sonnet");
        await client.setConfigOption("mode", "plan");
        expect(agentState.configSets).toEqual([["model", "sonnet"]]);
        expect(agentState.modeSets).toEqual(["plan"]);
        expect(agentState.newSessions).toEqual([]);
        expect(events.at(-1)).toMatchObject({
          type: "session_config",
          options: [
            { id: "model", currentValue: "sonnet" },
            { id: "mode", currentValue: "plan" },
          ],
        });
      } finally {
        client.close();
      }
    },
  );

  it("initializes and opens a session with the MCP servers", async () => {
    const { client, agentState } = setup(async () => "end_turn");
    const sessionId = await client.start({
      cwd: "/work",
      mcpServers: [
        {
          type: "http",
          name: "everything",
          url: "http://localhost:3001/mcp",
          headers: [{ name: "Authorization", value: "Bearer x" }],
        },
        { type: "stdio", name: "fs", command: "/bin/mcp-fs", args: ["-v"], env: [] },
      ],
    });
    expect(sessionId).toBe("agent-session-1");
    expect(agentState.newSessions).toEqual([
      {
        cwd: "/work",
        mcpServers: [
          {
            type: "http",
            name: "everything",
            url: "http://localhost:3001/mcp",
            headers: [{ name: "Authorization", value: "Bearer x" }],
          },
          { name: "fs", command: "/bin/mcp-fs", args: ["-v"], env: [] },
        ],
      },
    ]);
    client.close();
  });

  it("streams normalized updates in order and returns the stop reason", async () => {
    const { client, events } = setup(async (turn) => {
      await turn.update({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "thinking" },
      });
      await turn.update({
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Read README.md",
        kind: "read",
        status: "pending",
        locations: [{ path: "/work/README.md" }],
      });
      await turn.update({
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "# Hi" } }],
      });
      await turn.update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `echo: ${turn.text}` },
      });
      return "end_turn";
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    await expect(client.prompt("hello")).resolves.toBe("end_turn");
    expect(events).toEqual([
      { type: "agent_thought_chunk", text: "thinking" },
      {
        type: "tool_call",
        toolCallId: "t1",
        title: "Read README.md",
        kind: "read",
        status: "pending",
        locations: ["/work/README.md"],
      },
      {
        type: "tool_call_update",
        toolCallId: "t1",
        status: "completed",
        text: "# Hi",
      },
      { type: "agent_message_chunk", text: "echo: hello" },
    ]);
    client.close();
  });

  it("round-trips a permission request", async () => {
    let answer: unknown = null;
    const { client, events } = setup(async (turn) => {
      answer = await turn.requestPermission("t1", "Run npm test", ALLOW_DENY);
      return "end_turn";
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    const turn = client.prompt("go");
    await until(() => events.some((e) => e.type === "permission_request"));
    expect(events[0]).toEqual({
      type: "permission_request",
      requestId: "perm-1",
      toolCallId: "t1",
      title: "Run npm test",
      options: ALLOW_DENY,
    });
    expect(
      client.respondToPermission("perm-1", {
        outcome: "selected",
        optionId: "not-offered",
      }),
    ).toBe(false);
    expect(client.respondToPermission("perm-9", { outcome: "cancelled" })).toBe(
      false,
    );
    expect(
      client.respondToPermission("perm-1", { outcome: "selected", optionId: "allow" }),
    ).toBe(true);
    await expect(turn).resolves.toBe("end_turn");
    expect(answer).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    expect(events[1]).toEqual({
      type: "permission_resolved",
      requestId: "perm-1",
      outcome: { outcome: "selected", optionId: "allow" },
    });
    client.close();
  });

  it("cancels a turn and answers its pending permission as cancelled", async () => {
    let answer: unknown = null;
    const { client, events, agentState } = setup(async (turn) => {
      answer = await turn.requestPermission("t1", "Delete dist", ALLOW_DENY);
      await aborted(turn.signal);
      return "cancelled";
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    const turn = client.prompt("go");
    await until(() => events.length > 0);
    await client.cancel();
    await expect(turn).resolves.toBe("cancelled");
    expect(agentState.cancels).toBe(1);
    expect(answer).toEqual({ outcome: { outcome: "cancelled" } });
    expect(events.map((e) => e.type)).toEqual([
      "permission_request",
      "permission_resolved",
    ]);
    client.close();
  });

  it("surfaces a session/new failure from the agent", async () => {
    const { client } = setup(async () => "end_turn", {
      failNewSession: "Authentication required",
    });
    await expect(client.start({ cwd: "/work", mcpServers: [] })).rejects.toThrow();
    client.close();
  });

  it("publishes initial Copilot config options and updates them via setConfigOption", async () => {
    const { client, events, agentState } = setup(async () => "end_turn", {
      configOptions: [
        {
          type: "select",
          id: "mode",
          name: "Mode",
          category: "mode",
          currentValue: "agent",
          options: [
            { value: "agent", name: "Agent" },
            { value: "plan", name: "Plan" },
          ],
        },
        {
          type: "select",
          id: "allow_all",
          name: "Allow All",
          category: "permissions",
          currentValue: "off",
          options: [
            { value: "on", name: "On" },
            { value: "off", name: "Off" },
          ],
        },
      ],
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    expect(events[0]).toMatchObject({
      type: "session_config",
      options: [
        { id: "mode", currentValue: "agent" },
        { id: "allow_all", currentValue: "off" },
      ],
    });
    await client.setConfigOption("mode", "plan");
    expect(agentState.configSets).toEqual([["mode", "plan"]]);
    expect(events[1]).toMatchObject({
      type: "session_config",
      options: [
        { id: "mode", currentValue: "plan" },
        { id: "allow_all", currentValue: "off" },
      ],
    });
    await expect(client.setConfigOption("unknown_key", "foo")).rejects.toThrow(
      AgentConfigError,
    );
    await expect(client.setConfigOption("mode", "invalid_mode")).rejects.toThrow(
      AgentConfigError,
    );
    client.close();
  });

  it("restores a saved Copilot session via session/load when loadSession is advertised", async () => {
    const { client, agentState } = setup(async () => "end_turn", {
      loadSession: true,
    });
    const sessionId = await client.start({
      cwd: "/work",
      mcpServers: [],
      resumeSessionId: "saved-copilot-session-42",
    });
    expect(sessionId).toBe("saved-copilot-session-42");
    expect(agentState.loadSessions).toEqual([
      { sessionId: "saved-copilot-session-42", cwd: "/work", mcpServers: [] },
    ]);
    client.close();
  });

  it("reports Claude Code's settings and changes one through set_config_option", async () => {
    const { client, events, agentState } = setup(async () => "end_turn", {
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: "default",
          options: [
            {
              group: "current",
              name: "Current models",
              options: [{ value: "default", name: "Default (recommended)" }],
            },
            {
              group: "older",
              name: "Older models",
              options: [{ value: "sonnet", name: "Sonnet" }],
            },
          ],
        },
        {
          id: "mode",
          name: "Mode",
          category: "mode",
          type: "select",
          currentValue: "default",
          options: [
            { value: "default", name: "Manual" },
            { value: "plan", name: "Plan" },
          ],
        },
      ],
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    expect(events).toEqual([
      {
        type: "session_config",
        options: [
          {
            type: "select",
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "default",
            options: [
              { value: "default", name: "Default (recommended)" },
              { value: "sonnet", name: "Sonnet" },
            ],
          },
          expect.objectContaining({ id: "mode", currentValue: "default" }),
        ],
      },
    ]);

    await client.setConfigOption("model", "sonnet");
    expect(agentState.configSets).toEqual([["model", "sonnet"]]);
    expect(events.at(-1)).toMatchObject({
      type: "session_config",
      options: [{ id: "model", currentValue: "sonnet" }, { id: "mode" }],
    });

    await expect(client.setConfigOption("model", "gpt")).rejects.toBeInstanceOf(
      AgentConfigError,
    );
    await expect(client.setConfigOption("speed", "fast")).rejects.toBeInstanceOf(
      AgentConfigError,
    );
    expect(agentState.configSets).toHaveLength(1);
    client.close();
  });

  it("folds legacy modes into a mode setting and tracks current_mode_update", async () => {
    let turnRef: FakeTurn | null = null;
    const { client, events, agentState } = setup(
      async (turn) => {
        turnRef = turn;
        await turn.update({ sessionUpdate: "current_mode_update", currentModeId: "plan" });
        return "end_turn";
      },
      {
        modes: {
          currentModeId: "default",
          availableModes: [
            { id: "default", name: "Manual" },
            { id: "acceptEdits", name: "Accept edits" },
            { id: "plan", name: "Plan" },
          ],
        },
      },
    );
    await client.start({ cwd: "/work", mcpServers: [] });
    expect(events.at(-1)).toMatchObject({
      type: "session_config",
      options: [{ id: "mode", category: "mode", currentValue: "default" }],
    });

    await client.setConfigOption("mode", "acceptEdits");
    expect(agentState.modeSets).toEqual(["acceptEdits"]);
    expect(agentState.configSets).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      options: [{ id: "mode", currentValue: "acceptEdits" }],
    });

    await client.prompt("plan it");
    expect(turnRef).not.toBeNull();
    expect(events.at(-1)).toMatchObject({
      options: [{ id: "mode", currentValue: "plan" }],
    });
    client.close();
  });

  it("normalizes Claude Code tool names, streamed input, diffs, commands, usage and title", async () => {
    const { client, events } = setup(async (turn) => {
      await turn.update({
        sessionUpdate: "available_commands_update",
        availableCommands: [
          { name: "review", description: "Review a PR", input: { hint: "PR number" } },
          { name: "compact", description: "Compact the context" },
        ],
      });
      await turn.update({
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Preparing file…",
        kind: "edit",
        status: "pending",
        rawInput: {},
        _meta: { claudeCode: { toolName: "Write" } },
      });
      await turn.update({
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        title: "Write hello.txt",
        rawInput: { file_path: "/w/hello.txt", content: "hi" },
        locations: [{ path: "/w/hello.txt" }],
        content: [{ type: "diff", path: "/w/hello.txt", oldText: null, newText: "hi" }],
        _meta: { claudeCode: { toolName: "Write" } },
      });
      await turn.update({ sessionUpdate: "usage_update", used: 22_000, size: 1_000_000, cost: { amount: 0.11, currency: "USD" } });
      await turn.update({ sessionUpdate: "session_info_update", title: "Hello file" });
      return "end_turn";
    });
    await client.start({ cwd: "/w", mcpServers: [] });
    await client.prompt("go");
    expect(events).toEqual([
      {
        type: "available_commands",
        commands: [
          { name: "review", description: "Review a PR", hint: "PR number" },
          { name: "compact", description: "Compact the context" },
        ],
      },
      {
        type: "tool_call",
        toolCallId: "t1",
        title: "Preparing file…",
        kind: "edit",
        status: "pending",
        rawInput: {},
        toolName: "Write",
      },
      {
        type: "tool_call_update",
        toolCallId: "t1",
        title: "Write hello.txt",
        rawInput: { file_path: "/w/hello.txt", content: "hi" },
        locations: ["/w/hello.txt"],
        toolName: "Write",
        diffs: [{ path: "/w/hello.txt", oldText: null, newText: "hi" }],
      },
      { type: "usage", used: 22_000, size: 1_000_000, cost: { amount: 0.11, currency: "USD" } },
      { type: "session_info", title: "Hello file" },
    ]);
    client.close();
  });

  it("normalizes github.com/copilot/sessionEvent activity notifications", async () => {
    const { client, events } = setup(async (turn) => {
      await turn.notifyCopilotEvent({ type: "assistant.turn_start" });
      await turn.update({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "done" },
      });
      await turn.notifyCopilotEvent({
        type: "assistant.idle",
        data: { aborted: false },
      });
      return "end_turn";
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    await expect(client.prompt("hi")).resolves.toBe("end_turn");
    expect(events).toEqual([
      { type: "activity", kind: "turn_start" },
      { type: "agent_message_chunk", text: "done" },
      { type: "activity", kind: "assistant_idle", aborted: false },
    ]);
    client.close();
  });

  it("records the tokens a turn used, then ends the turn", async () => {
    const { client, events } = setup(async () => "end_turn", {
      promptResponse: {
        usage: {
          inputTokens: 2,
          outputTokens: 3,
          totalTokens: 20_345,
          cachedReadTokens: 9_446,
          cachedWriteTokens: 10_894,
        },
        _meta: {
          quota: {
            model_usage: [
              {
                model: "claude-haiku-5-5",
                token_count: { inputTokens: 1_175, outputTokens: 13, cachedInputTokens: 9_446 },
              },
            ],
          },
        },
      },
    });
    await client.start({ cwd: "/work", mcpServers: [] });
    await expect(client.prompt("hi")).resolves.toBe("end_turn");
    expect(events).toEqual([
      expect.objectContaining({
        type: "turn_usage",
        inputTokens: 2,
        outputTokens: 3,
        totalTokens: 20_345,
        cachedReadTokens: 9_446,
        cachedWriteTokens: 10_894,
        models: [
          {
            model: "claude-haiku-5-5",
            inputTokens: 1_175,
            outputTokens: 13,
            cachedReadTokens: 9_446,
          },
        ],
      }),
    ]);
    client.close();
  });

  it("records no usage event when the agent reports none", async () => {
    const { client, events } = setup(async () => "end_turn");
    await client.start({ cwd: "/work", mcpServers: [] });
    await client.prompt("hi");
    expect(events.filter((event) => event.type === "turn_usage")).toEqual([]);
    client.close();
  });
});
