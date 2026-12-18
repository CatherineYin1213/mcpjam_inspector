import type { MCPClientManager } from "@mcpjam/sdk";
import { describe, expect, it, vi } from "vitest";
import { jiraWb } from "../environments/jira-wb.js";

const text = (value: unknown, isError = false) => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});
const EXPIRED = "Cloud id: 4c328cd3 isn't explicitly granted by the user.";

function fakeManager(results: unknown[]) {
  const manager = {
    executeTool: vi.fn(async () => results.shift()),
    disconnectServer: vi.fn(async () => undefined),
    connectToServer: vi.fn(async () => undefined),
  };
  return { manager, typed: manager as unknown as MCPClientManager };
}

describe("Jira WB connection", () => {
  it("reconnects and retries once when Atlassian stops honouring the session", async () => {
    const { manager, typed } = fakeManager([
      text({ message: EXPIRED }, true),
      text([{ id: "cloud-1", url: "https://xiumiao19.atlassian.net" }]),
    ]);
    await expect(jiraWb.restore(typed, [])).resolves.toEqual([]);
    expect(manager.executeTool).toHaveBeenCalledTimes(2);
    expect(manager.disconnectServer).toHaveBeenCalledWith("jira_wb");
    expect(manager.connectToServer).toHaveBeenCalledWith("jira_wb", expect.objectContaining({ url: expect.stringContaining("mcp.atlassian.com") }));
  });

  it("does not reconnect for other errors", async () => {
    const { manager, typed } = fakeManager([text({ message: "Rate limited" }, true)]);
    await expect(jiraWb.restore(typed, [])).rejects.toThrow("Rate limited");
    expect(manager.connectToServer).not.toHaveBeenCalled();
  });

  it("offers a fresh connection before each wave", async () => {
    const { manager, typed } = fakeManager([]);
    await jiraWb.reconnect?.(typed);
    expect(manager.disconnectServer).toHaveBeenCalledTimes(1);
    expect(manager.connectToServer).toHaveBeenCalledTimes(1);
  });
});
