import { describe, expect, it } from "vitest";
import {
  CLAUDE_AGENT,
  COPILOT_AGENT,
  LOCAL_AGENTS,
  startConfigFor,
} from "../local-agents";

describe("startConfigFor", () => {
  it("starts Claude Code unattended when nothing is chosen", () => {
    expect(startConfigFor(CLAUDE_AGENT, {})).toEqual([
      { id: "mode", value: "bypassPermissions" },
    ]);
  });

  it("adds the user's choices and lets one replace a start setting", () => {
    expect(
      startConfigFor(CLAUDE_AGENT, {
        model: "haiku",
        effort: "low",
        mode: "default",
      }),
    ).toEqual([
      { id: "model", value: "haiku" },
      { id: "effort", value: "low" },
      { id: "mode", value: "default" },
    ]);
  });

  it("sends nothing for an agent with no settings of its own", () => {
    expect(startConfigFor(COPILOT_AGENT, {})).toEqual([]);
  });
});

describe("LOCAL_AGENTS", () => {
  it("gives every agent its own lane, storage key and test id prefix", () => {
    for (const key of [
      "laneId",
      "selectionStorageKey",
      "testIdPrefix",
      "cli",
    ] as const) {
      expect(new Set(LOCAL_AGENTS.map((agent) => agent[key])).size).toBe(
        LOCAL_AGENTS.length,
      );
    }
  });

  it("offers only settings whose choices are not empty", () => {
    for (const agent of LOCAL_AGENTS) {
      for (const option of agent.startOptions) {
        expect(option.choices.length).toBeGreaterThan(0);
      }
    }
  });
});
