import { tool } from "ai";
import { z } from "zod/v4";
import { describe, expect, it, vi } from "vitest";
import { codexTools } from "../codex-tools.js";
import type { ToolCallRecord } from "../types.js";

const inputSchema = z.object({ key: z.string() });
const input = { key: "G2O-120" };

async function fixture(maxSteps = 3) {
  const calls: ToolCallRecord[] = [];
  const writtenKeys = vi.fn(() => [input.key]);
  const execute = vi.fn(async () => ({
    isError: false,
    content: [{ type: "text", text: "Done" }],
  }));
  const tools = await codexTools({
    tools: { mcp__linear__update_issue: tool({ inputSchema, execute }) },
    writtenKeys,
    calls,
    maxSteps,
  });
  const toolName = tools.listTools()[0]!.name;
  const controller = new AbortController();
  tools.begin(controller.signal, []);
  return { tools, calls, writtenKeys, execute, toolName, controller };
}

describe("Codex suite tools", () => {
  it("restores canonical tool names and records successful writes immediately", async () => {
    const { tools, calls, writtenKeys, toolName } = await fixture();
    const result = await tools.callTool({ toolName, input });
    expect(writtenKeys).toHaveBeenCalledWith(
      "mcp__linear__update_issue",
      input,
      result,
    );
    expect(calls).toMatchObject([
      {
        name: "mcp__linear__update_issue",
        ok: true,
        args: input,
        wroteKeys: [input.key],
        resultPreview: "Done",
      },
    ]);
    await tools.end();
    await expect(tools.callTool({ toolName, input })).rejects.toThrow(
      "No active",
    );
  });

  it("does not credit failed writes or execute invalid input", async () => {
    const { tools, calls, execute, writtenKeys, toolName } = await fixture();
    execute.mockResolvedValueOnce({
      isError: true,
      content: [{ type: "text", text: "Failed" }],
    });
    await tools.callTool({ toolName, input });
    await expect(tools.callTool({ toolName, input: {} })).rejects.toThrow();
    await expect(
      tools.callTool({ toolName: "toString", input }),
    ).rejects.toThrow("Unknown");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(writtenKeys).not.toHaveBeenCalled();
    expect(calls).toMatchObject([
      { ok: false, wroteKeys: [] },
      { ok: false, wroteKeys: [] },
    ]);
  });

  it("bounds each turn and stops dispatch when cancelled", async () => {
    const { tools, toolName, controller, execute } = await fixture(1);
    await tools.callTool({ toolName, input });
    await expect(tools.callTool({ toolName, input })).rejects.toThrow("limit");
    await tools.end();
    tools.begin(controller.signal, []);
    controller.abort(new Error("Stopped"));
    await expect(tools.callTool({ toolName, input })).rejects.toThrow(
      "Stopped",
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("drains an in-flight write before the workspace can be reset", async () => {
    const { tools, calls, execute, toolName } = await fixture();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    execute.mockImplementationOnce(async () => {
      await pending;
      return { isError: false, content: [] };
    });
    const call = tools.callTool({ toolName, input });
    await vi.waitFor(() => expect(execute).toHaveBeenCalled());
    const drained = tools.end().then(() => expect(calls).toHaveLength(1));
    release();
    await Promise.all([call, drained]);
  });
});
