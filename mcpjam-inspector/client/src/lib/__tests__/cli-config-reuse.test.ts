import { describe, expect, it } from "vitest";
import { cliServersToKeep } from "../cli-config-reuse";

const runtime = [
  { id: "Linear", status: "connected", config: { url: "https://mcp.linear.app/mcp" } },
  { id: "Jira", status: "connected", config: { url: "https://mcp.atlassian.com/v2/mcp?tools=all" } },
  { id: "Notion", status: "disconnected", config: { url: "https://mcp.notion.com/mcp" } },
  { id: "arXiv", status: "connected", config: { command: "uvx" } },
];

describe("cliServersToKeep", () => {
  it("keeps servers that are still connected at the same address", () => {
    const keep = cliServersToKeep({
      runtimeServers: runtime,
      cliServers: [
        { name: "Linear", url: "https://mcp.linear.app/mcp/" },
        { name: "Jira", url: "https://mcp.atlassian.com/v2/mcp?tools=all" },
        { name: "arXiv", command: "uvx" },
      ],
    });
    expect([...keep].sort()).toEqual(["Jira", "Linear", "arXiv"]);
  });

  it("reconnects servers that are disconnected, not running, or moved", () => {
    const keep = cliServersToKeep({
      runtimeServers: runtime,
      cliServers: [
        { name: "Notion", url: "https://mcp.notion.com/mcp" },
        { name: "Jira", url: "https://mcp.atlassian.com/v1/mcp" },
        { name: "GitHub", url: "https://api.githubcopilot.com/mcp/" },
      ],
    });
    expect([...keep]).toEqual([]);
  });
});
