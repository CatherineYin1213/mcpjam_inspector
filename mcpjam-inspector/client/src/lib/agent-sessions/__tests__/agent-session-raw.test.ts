import { describe, expect, it } from "vitest";
import { buildAgentSessionRawDocument } from "../agent-session-raw";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
} from "../agent-session-view";

describe("buildAgentSessionRawDocument", () => {
  it("bundles summary, config options, commands, and raw trace events", () => {
    let view = emptyAgentSessionView("sess-1");
    view = applyAgentTraceEvent(view, {
      sessionId: "sess-1",
      seq: 1,
      at: 1000,
      type: "session_config",
      options: [
        {
          type: "select",
          id: "mode",
          name: "Mode",
          category: "mode",
          currentValue: "agent",
          options: [{ value: "agent", name: "Agent" }],
        },
      ],
    });
    view = applyAgentTraceEvent(view, {
      sessionId: "sess-1",
      seq: 2,
      at: 1005,
      type: "available_commands",
      commands: [{ name: "plan", description: "Plan mode" }],
    });

    const summary = {
      id: "sess-1",
      cli: "copilot" as const,
      cwd: "/tmp/work",
      state: "running" as const,
      createdAt: 1000,
      updatedAt: 1005,
      lastSeq: 2,
    };

    const doc = buildAgentSessionRawDocument(summary, view);
    expect(doc.session).toEqual(summary);
    expect(doc.configOptions).toHaveLength(1);
    expect(doc.availableCommands).toEqual([
      { name: "plan", description: "Plan mode" },
    ]);
    expect(doc.events).toHaveLength(2);
  });
});
