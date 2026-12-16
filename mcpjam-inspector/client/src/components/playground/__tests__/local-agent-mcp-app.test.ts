import { describe, expect, it } from "vitest";
import { resolveLocalAgentMcpAppTool } from "../local-agent-mcp-app";

describe("resolveLocalAgentMcpAppTool", () => {
  const toolsMetadata = {
    create_view: {
      ui: { resourceUri: "ui://excalidraw/view.html" },
    },
  };
  const toolServerMap = {
    create_view: "Excalidraw (App)",
  };

  it("matches Copilot double-dash and Codex/Claude mcp__ prefixed UI tool titles", () => {
    expect(
      resolveLocalAgentMcpAppTool(
        "Excalidraw--App--create_view",
        toolsMetadata,
        toolServerMap,
      ),
    ).toMatchObject({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
    });

    expect(
      resolveLocalAgentMcpAppTool(
        "mcp__Excalidraw_App__create_view",
        toolsMetadata,
        toolServerMap,
      ),
    ).toMatchObject({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
    });
  });

  it("matches Claude Code's `Server: tool` titles", () => {
    expect(
      resolveLocalAgentMcpAppTool(
        "Excalidraw_App: create_view",
        toolsMetadata,
        toolServerMap,
      ),
    ).toMatchObject({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
    });
  });

  it("does not treat a non-MCP tool title as an MCP App", () => {
    expect(
      resolveLocalAgentMcpAppTool("Write notes.txt", toolsMetadata, toolServerMap),
    ).toBeNull();
  });
});
