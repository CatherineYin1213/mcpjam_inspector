import { describe, expect, it } from "vitest";
import {
  parseAllowedStdioConnect,
  startupStdioServers,
} from "../local-stdio-allowlist.js";

const env = {
  MCP_CONFIG_DATA: JSON.stringify({
    mcpServers: {
      arXiv: { command: "uvx", args: ["arxiv-mcp-server"] },
      DuckDuckGo: {
        command: "uvx",
        args: ["duckduckgo-mcp-server", "--search-rpm", "15"],
      },
      WithEnv: { command: "node", args: ["x.js"], env: { TOKEN: "placeholder" } },
      Notion: { type: "http", url: "https://mcp.notion.com/mcp" },
    },
  }),
};

const body = (serverConfig: Record<string, unknown>, extra = {}) => ({
  serverId: "arXiv",
  serverConfig,
  ...extra,
});

describe("startupStdioServers", () => {
  it("lists only stdio servers without their own env or cwd", () => {
    expect(startupStdioServers(env)).toEqual([
      { command: "uvx", args: ["arxiv-mcp-server"] },
      { command: "uvx", args: ["duckduckgo-mcp-server", "--search-rpm", "15"] },
    ]);
  });

  it("is empty without or with an unparsable MCP_CONFIG_DATA", () => {
    expect(startupStdioServers({})).toEqual([]);
    expect(startupStdioServers({ MCP_CONFIG_DATA: "{" })).toEqual([]);
  });
});

describe("parseAllowedStdioConnect", () => {
  it("accepts a command and args that match the startup list exactly", () => {
    expect(
      parseAllowedStdioConnect(
        body({ command: "uvx", args: ["arxiv-mcp-server"], timeout: 30000 }),
        env,
        false,
      ),
    ).toEqual({
      serverId: "arXiv",
      command: "uvx",
      args: ["arxiv-mcp-server"],
      timeout: 30000,
    });
  });

  it("refuses a command or args that are not in the startup list", () => {
    expect(parseAllowedStdioConnect(body({ command: "bash", args: ["-c", "id"] }), env, false)).toBeNull();
    expect(
      parseAllowedStdioConnect(body({ command: "uvx", args: ["arxiv-mcp-server", "--x"] }), env, false),
    ).toBeNull();
    expect(
      parseAllowedStdioConnect(body({ command: "uvx", args: ["duckduckgo-mcp-server"] }), env, false),
    ).toBeNull();
  });

  it("refuses a request that sets env or cwd, or a server that needs env", () => {
    expect(
      parseAllowedStdioConnect(
        body({ command: "uvx", args: ["arxiv-mcp-server"], env: { A: "1" } }),
        env,
        false,
      ),
    ).toBeNull();
    expect(
      parseAllowedStdioConnect(body({ command: "uvx", args: ["arxiv-mcp-server"], cwd: "/" }), env, false),
    ).toBeNull();
    expect(parseAllowedStdioConnect(body({ command: "node", args: ["x.js"] }), env, false)).toBeNull();
  });

  it("leaves hosted mode and signed-in requests to their own paths", () => {
    const allowed = body({ command: "uvx", args: ["arxiv-mcp-server"] });
    expect(parseAllowedStdioConnect(allowed, env, true)).toBeNull();
    expect(parseAllowedStdioConnect({ ...allowed, projectId: "p1" }, env, false)).toBeNull();
    expect(parseAllowedStdioConnect({ serverConfig: allowed.serverConfig }, env, false)).toBeNull();
  });
});
