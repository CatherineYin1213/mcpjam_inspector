import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Hono } from "hono";
import {
  createMockMcpClientManager,
  createTestApp,
  type MockMCPClientManager,
} from "./helpers/index.js";

describe("Direct local unauthenticated HTTP connect", () => {
  let mcpClientManager: MockMCPClientManager;
  let app: Hono;

  beforeEach(() => {
    vi.clearAllMocks();
    mcpClientManager = createMockMcpClientManager();
    app = createTestApp(mcpClientManager, "connect");
  });

  it("connects an HTTP server directly without projectId or bearer token", async () => {
    mcpClientManager.getInitializationInfo.mockReturnValue({
      serverInfo: { name: "excalidraw", version: "1.0.0" },
    });

    const res = await app.request("/api/mcp/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverId: "Excalidraw",
        serverName: "Excalidraw",
        serverConfig: {
          url: "https://mcp.excalidraw.com/mcp",
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      success?: boolean;
      status?: string;
      initInfo?: unknown;
    };
    expect(data).toEqual({
      success: true,
      status: "connected",
      initInfo: { serverInfo: { name: "excalidraw", version: "1.0.0" } },
    });
    expect(mcpClientManager.connectToServer).toHaveBeenCalledWith(
      "Excalidraw",
      expect.objectContaining({
        url: "https://mcp.excalidraw.com/mcp",
      }),
    );
  });

  it("returns 401 with oauthRequired when the upstream HTTP server returns 401", async () => {
    mcpClientManager.connectToServer.mockRejectedValueOnce(
      new Error("HTTP 401 Unauthorized"),
    );

    const res = await app.request("/api/mcp/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverId: "GitHub",
        serverName: "GitHub",
        serverConfig: {
          url: "https://api.githubcopilot.com/mcp/",
        },
      }),
    });

    expect(res.status).toBe(401);
    const data = (await res.json()) as {
      oauthRequired?: boolean;
      details?: { oauthRequired?: boolean };
    };
    expect(data.oauthRequired ?? data.details?.oauthRequired).toBe(true);
    expect(mcpClientManager.removeServer).toHaveBeenCalledWith("GitHub");
  });

  it("rejects stdio configs on the unauthenticated direct connect path", async () => {
    const res = await app.request("/api/mcp/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverId: "BadStdio",
        serverConfig: {
          command: "npx",
          args: ["-y", "some-pkg"],
        },
      }),
    });

    expect(res.status).toBe(400);
    expect(mcpClientManager.connectToServer).not.toHaveBeenCalled();
  });

  it("rejects non-http(s) URLs on the unauthenticated direct connect path", async () => {
    const res = await app.request("/api/mcp/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverId: "BadScheme",
        serverConfig: {
          url: "file:///etc/passwd",
        },
      }),
    });

    expect(res.status).toBe(400);
    expect(mcpClientManager.connectToServer).not.toHaveBeenCalled();
  });
});
