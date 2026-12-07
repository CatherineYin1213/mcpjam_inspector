import { describe, expect, it } from "vitest";
import { AgentTraceEventBodySchema } from "../../../../shared/agent-session-trace.js";
import {
  MAX_RAW_JSON_CHARS,
  boundJson,
  normalizeCopilotSessionEvent,
  normalizePermissionRequest,
  normalizePromptUsage,
  normalizeSessionConfigOptions,
  normalizeSessionUpdate,
} from "../trace-normalizer.js";

describe("normalizeSessionUpdate", () => {
  it("maps message chunks, keeping non-text content types", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi" },
        messageId: "m1",
      }),
    ).toEqual({ type: "agent_message_chunk", text: "hi", messageId: "m1" });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "image", data: "AAAA", mimeType: "image/png" },
      }),
    ).toEqual({ type: "agent_message_chunk", text: "", contentType: "image" });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "resource_link", name: "a", uri: "file:///a.ts" },
      }),
    ).toEqual({
      type: "agent_message_chunk",
      text: "file:///a.ts",
      contentType: "resource_link",
    });
  });

  it("maps tool calls with locations and bounded raw input", () => {
    const event = normalizeSessionUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "Edit a.ts",
      kind: "edit",
      status: "in_progress",
      locations: [{ path: "/w/a.ts", line: 3 }],
      rawInput: { path: "/w/a.ts" },
    });
    expect(event).toEqual({
      type: "tool_call",
      toolCallId: "t1",
      title: "Edit a.ts",
      kind: "edit",
      status: "in_progress",
      locations: ["/w/a.ts"],
      rawInput: { path: "/w/a.ts" },
    });
    expect(AgentTraceEventBodySchema.safeParse(event).success).toBe(true);
  });

  it("joins tool output text, diffs and terminals", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        status: "failed",
        content: [
          { type: "content", content: { type: "text", text: "boom" } },
          { type: "diff", path: "/w/a.ts", newText: "x" },
          { type: "terminal", terminalId: "term-1" },
        ],
        rawOutput: { code: 1 },
      }),
    ).toEqual({
      type: "tool_call_update",
      toolCallId: "t1",
      status: "failed",
      text: "boom\ndiff: /w/a.ts\nterminal: term-1",
      diffs: [{ path: "/w/a.ts", newText: "x" }],
      rawOutput: { code: 1 },
    });
  });

  it("maps plans, available commands, config updates and drops echoes", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "plan",
        entries: [{ content: "Write tests", priority: "high", status: "pending" }],
      }),
    ).toEqual({
      type: "plan",
      entries: [{ content: "Write tests", priority: "high", status: "pending" }],
    });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "available_commands_update",
        availableCommands: [
          {
            name: "plan",
            description: "Create an implementation plan",
            input: { hint: "prompt" },
          },
        ],
      }),
    ).toEqual({
      type: "available_commands",
      commands: [
        {
          name: "plan",
          description: "Create an implementation plan",
          inputHint: "prompt",
        },
      ],
    });
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "echo" },
      }),
    ).toBeNull();
  });
});

describe("normalizeSessionConfigOptions", () => {
  it("normalizes Copilot select config options (mode and allow_all)", () => {
    const options = normalizeSessionConfigOptions([
      {
        type: "select",
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "https://agentclientprotocol.com/protocol/session-modes#agent",
        options: [
          {
            value: "https://agentclientprotocol.com/protocol/session-modes#agent",
            name: "Agent",
          },
          {
            value: "https://agentclientprotocol.com/protocol/session-modes#plan",
            name: "Plan",
          },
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
    ]);
    expect(options).toHaveLength(2);
    expect(options[0].id).toBe("mode");
    expect(options[1]).toMatchObject({ id: "allow_all", currentValue: "off" });
  });

  it("falls back to legacy modes when configOptions is absent", () => {
    const options = normalizeSessionConfigOptions(undefined, {
      currentModeId: "agent",
      availableModes: [
        { id: "agent", name: "Agent" },
        { id: "plan", name: "Plan" },
      ],
    });
    expect(options).toEqual([
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "agent",
        options: [
          { value: "agent", name: "Agent" },
          { value: "plan", name: "Plan" },
        ],
      },
    ]);
  });
  it("normalizes usage_update, session_info_update, legacy models, and prompt usage", () => {
    expect(
      normalizeSessionUpdate({
        sessionUpdate: "usage_update",
        used: 22607,
        size: 922000,
        cost: { amount: 0.04, currency: "USD" },
      }),
    ).toEqual({
      type: "usage",
      used: 22607,
      size: 922000,
      cost: { amount: 0.04, currency: "USD" },
    });

    expect(
      normalizeSessionUpdate({
        sessionUpdate: "session_info_update",
        title: "Investigate auth flow",
      }),
    ).toEqual({ type: "session_info", title: "Investigate auth flow" });

    expect(
      normalizePromptUsage({
        inputTokens: 21266,
        outputTokens: 5,
        totalTokens: 21271,
        cachedReadTokens: 7680,
      }),
    ).toMatchObject({
      type: "turn_usage",
      inputTokens: 21266,
      outputTokens: 5,
      totalTokens: 21271,
      cachedReadTokens: 7680,
    });

    expect(
      normalizeSessionConfigOptions(undefined, undefined, {
        currentModelId: "claude-sonnet-4.5",
        availableModels: [
          { modelId: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
          { modelId: "gpt-5", name: "GPT-5" },
        ],
      }),
    ).toEqual([
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "claude-sonnet-4.5",
        options: [
          { value: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
          { value: "gpt-5", name: "GPT-5" },
        ],
      },
    ]);
  });
});

describe("normalizeCopilotSessionEvent", () => {
  it("normalizes Copilot foreground/session activity notifications", () => {
    expect(
      normalizeCopilotSessionEvent({ type: "assistant.turn_start" }),
    ).toEqual({ type: "activity", kind: "turn_start" });
    expect(
      normalizeCopilotSessionEvent({
        type: "assistant.idle",
        data: { aborted: true },
        agentId: "sub-1",
      }),
    ).toEqual({
      type: "activity",
      kind: "assistant_idle",
      aborted: true,
      agentId: "sub-1",
    });
    expect(normalizeCopilotSessionEvent({ type: "session.idle" })).toEqual({
      type: "activity",
      kind: "session_idle",
    });
    expect(
      normalizeCopilotSessionEvent({ type: "unknown.event" }),
    ).toBeNull();
  });
});

describe("normalizePermissionRequest", () => {
  it("keeps the tool call and the offered options", () => {
    expect(
      normalizePermissionRequest("perm-1", {
        sessionId: "s",
        toolCall: { toolCallId: "t1", title: "Run rm -rf dist" },
        options: [
          { optionId: "a", name: "Allow", kind: "allow_once", _meta: { x: 1 } },
        ],
      }),
    ).toEqual({
      type: "permission_request",
      requestId: "perm-1",
      toolCallId: "t1",
      title: "Run rm -rf dist",
      options: [{ optionId: "a", name: "Allow", kind: "allow_once" }],
    });
  });
});

describe("boundJson", () => {
  it("passes small values through and truncates large ones", () => {
    expect(boundJson({ a: 1 })).toEqual({ a: 1 });
    const big = boundJson({ blob: "x".repeat(MAX_RAW_JSON_CHARS * 2) });
    expect(big).toMatchObject({ truncated: true });
    expect(JSON.stringify(big).length).toBeLessThan(MAX_RAW_JSON_CHARS + 100);
  });

  it("describes values that cannot be serialized", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(boundJson(cyclic)).toHaveProperty("unserializable");
  });
});
