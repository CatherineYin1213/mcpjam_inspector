import { describe, expect, it } from "vitest";
import type { ServerWithName } from "@/state/app-types";
import { buildAgentMcpServers } from "../agent-mcp-servers";

function makeServer(
  name: string,
  config: ServerWithName["config"],
  connectionStatus: ServerWithName["connectionStatus"] = "connected",
): ServerWithName {
  return {
    name,
    config,
    connectionStatus,
    lastConnectionTime: new Date(0),
    retryCount: 0,
  };
}

describe("buildAgentMcpServers", () => {
  it("converts connected HTTP and stdio servers and skips disconnected or invalid entries", () => {
    const servers: Record<string, ServerWithName> = {
      httpOk: makeServer("httpOk", {
        url: new URL("http://127.0.0.1:3001/mcp"),
        requestInit: { headers: { Authorization: "Bearer tok" } },
      }),
      stdioOk: makeServer("stdioOk", {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-everything"],
        env: { DEBUG: "1" },
      }),
      offline: makeServer(
        "offline",
        { url: new URL("http://127.0.0.1:3002/mcp") },
        "disconnected",
      ),
    };

    expect(
      buildAgentMcpServers(["httpOk", "stdioOk", "offline", "missing"], servers),
    ).toEqual([
      {
        type: "http",
        name: "httpOk",
        url: "http://127.0.0.1:3001/mcp",
        headers: [{ name: "Authorization", value: "Bearer tok" }],
      },
      {
        type: "stdio",
        name: "stdioOk",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-everything"],
        env: [{ name: "DEBUG", value: "1" }],
      },
    ]);
  });

  it("sanitizes server display names with spaces or punctuation for Codex/ACP compatibility", () => {
    const servers: Record<string, ServerWithName> = {
      "Excalidraw (App)": makeServer("Excalidraw (App)", {
        url: new URL("https://mcp.excalidraw.com/mcp"),
      }),
      "Excalidraw [App]": makeServer("Excalidraw [App]", {
        url: new URL("https://mcp.excalidraw.com/v2"),
      }),
    };

    expect(
      buildAgentMcpServers(["Excalidraw (App)", "Excalidraw [App]"], servers),
    ).toEqual([
      {
        type: "http",
        name: "Excalidraw_App",
        url: "https://mcp.excalidraw.com/mcp",
        headers: [],
      },
      {
        type: "http",
        name: "Excalidraw_App_2",
        url: "https://mcp.excalidraw.com/v2",
        headers: [],
      },
    ]);
  });

  it("forwards OAuth Bearer token for connected remote SaaS servers without duplicating explicit Authorization headers", () => {
    const servers: Record<string, ServerWithName> = {
      linear: {
        ...makeServer("linear", {
          url: new URL("https://mcp.linear.app/mcp"),
        }),
        oauthTokens: {
          access_token: "lin_oauth_tok",
          token_type: "Bearer",
        },
      },
      customAuth: {
        ...makeServer("customAuth", {
          url: new URL("https://mcp.example.com/mcp"),
          requestInit: { headers: { authorization: "Bearer explicit_tok" } },
        }),
        oauthTokens: {
          access_token: "ignored_oauth_tok",
          token_type: "Bearer",
        },
      },
    };

    expect(buildAgentMcpServers(["linear", "customAuth"], servers)).toEqual([
      {
        type: "http",
        name: "linear",
        url: "https://mcp.linear.app/mcp",
        headers: [{ name: "Authorization", value: "Bearer lin_oauth_tok" }],
      },
      {
        type: "http",
        name: "customAuth",
        url: "https://mcp.example.com/mcp",
        headers: [{ name: "authorization", value: "Bearer explicit_tok" }],
      },
    ]);
  });
});
