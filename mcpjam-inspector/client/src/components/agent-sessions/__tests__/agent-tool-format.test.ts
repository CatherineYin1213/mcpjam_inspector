import { describe, expect, it } from "vitest";
import { diffLines, relativeTo, toolHeadline } from "../agent-tool-format";

const tool = (fields: Record<string, unknown>) => ({
  kind: "tool" as const,
  key: "1",
  toolCallId: "t1",
  title: "Terminal",
  ...fields,
});

describe("toolHeadline", () => {
  it("shows Claude Code tools as Name(argument)", () => {
    expect(
      toolHeadline(tool({ toolName: "Bash", rawInput: { command: "npm test" } })),
    ).toEqual({ name: "Bash", argument: "npm test" });
    expect(
      toolHeadline(
        tool({ toolName: "Edit", rawInput: { file_path: "/w/app/src/a.ts" } }),
        "/w/app",
      ),
    ).toEqual({ name: "Edit", argument: "src/a.ts" });
    expect(toolHeadline(tool({ toolName: "TodoWrite" }))).toEqual({
      name: "Update Todos",
    });
    expect(
      toolHeadline(tool({ toolName: "mcp__github__create_issue", rawInput: {} })),
    ).toEqual({ name: "github · create_issue" });
  });

  it("falls back to the ACP title for agents without tool names", () => {
    expect(toolHeadline(tool({ title: "Read file" }))).toEqual({
      name: "Read file",
    });
  });

  it("clips long and multi-line arguments", () => {
    const { argument } = toolHeadline(
      tool({ toolName: "Bash", rawInput: { command: "echo a\necho b" } }),
    );
    expect(argument).toBe("echo a …");
  });
});

describe("relativeTo", () => {
  it("only strips a real folder prefix", () => {
    expect(relativeTo("/w/app/x.ts", "/w/app")).toBe("x.ts");
    expect(relativeTo("/w/apple/x.ts", "/w/app")).toBe("/w/apple/x.ts");
  });
});

describe("diffLines", () => {
  it("marks every line of a new file as added", () => {
    expect(diffLines(null, "a\nb")).toEqual([
      { kind: "add", text: "a" },
      { kind: "add", text: "b" },
    ]);
  });

  it("collapses long unchanged runs to a little context", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = before.replace("line 10", "LINE 10");
    const lines = diffLines(before, after);
    expect(lines.filter((line) => line.kind === "remove")).toEqual([
      { kind: "remove", text: "line 10" },
    ]);
    expect(lines.filter((line) => line.kind === "add")).toEqual([
      { kind: "add", text: "LINE 10" },
    ]);
    expect(lines.filter((line) => line.kind === "gap")).toHaveLength(2);
    expect(lines.filter((line) => line.kind === "context")).toHaveLength(6);
  });
});
