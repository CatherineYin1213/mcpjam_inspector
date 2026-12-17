import { describe, expect, it } from "vitest";
import { toolCallArguments } from "../trace-tool-input";

describe("toolCallArguments", () => {
  it("takes the arguments out of Codex's envelope", () => {
    const input = { server: "Excalidraw_App", tool: "create_view", arguments: { elements: "[]" } };
    expect(toolCallArguments(input)).toEqual({ elements: "[]" });
  });

  it("keeps input that only resembles the envelope", () => {
    const withMore = { server: "db-1", tool: "psql", arguments: ["-c"], timeout: 5 };
    expect(toolCallArguments(withMore)).toBe(withMore);
    const otherTypes = { server: 1, tool: "psql", arguments: [] };
    expect(toolCallArguments(otherTypes)).toBe(otherTypes);
    expect(toolCallArguments("ls")).toBe("ls");
    expect(toolCallArguments(null)).toBeNull();
  });
});
