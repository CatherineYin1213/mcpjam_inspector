import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listTools = vi.hoisted(() => vi.fn());

vi.mock("@/lib/apis/mcp-tools-api", () => ({ listToolsForServers: listTools }));
vi.mock("@/state/app-state-context", () => ({
  useSharedAppState: () => ({
    servers: {
      Linear: { connectionStatus: "connected" },
      Broken: { connectionStatus: "connected" },
      Slack: { connectionStatus: "disconnected" },
    },
  }),
}));

import { LocalAgentAttachedServers } from "../local-agent-attached-servers";

const servers = [
  { name: "Linear", type: "http" },
  { name: "Broken", type: "http" },
  { name: "Slack", type: "http" },
];

beforeEach(() => {
  listTools.mockReset();
});

describe("LocalAgentAttachedServers", () => {
  it("lists nothing until a server is expanded, then shows its tools", async () => {
    listTools.mockResolvedValue({
      results: {
        Linear: {
          tools: [
            { name: "list_issues", description: "List issues in a team.", inputSchema: { type: "object" } },
            { name: "create_issue", inputSchema: { type: "object" } },
          ],
        },
      },
      errors: {},
    });
    render(<LocalAgentAttachedServers servers={servers} />);
    expect(listTools).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Linear/ }));
    const list = await screen.findByRole("list", { name: "Linear tools" });
    expect(listTools).toHaveBeenCalledWith(["Linear"], { refresh: false });
    expect(list.textContent).toContain("list_issues");
    expect(list.textContent).toContain("List issues in a team.");
    expect(list.textContent).toContain("create_issue");
    expect(screen.getByText("2 tools")).toBeVisible();
  });

  it("says when a server can't be listed and retries on request", async () => {
    listTools.mockResolvedValue({ results: {}, errors: { Broken: new Error("boom") } });
    render(<LocalAgentAttachedServers servers={servers} />);

    fireEvent.click(screen.getByRole("button", { name: /Broken/ }));
    expect(await screen.findByText("Couldn't list tools for Broken.")).toBeVisible();
    expect(screen.queryByText(/boom/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(listTools).toHaveBeenCalledTimes(2);
  });

  it("asks to connect a server the Inspector isn't connected to", () => {
    render(<LocalAgentAttachedServers servers={servers} />);
    fireEvent.click(screen.getByRole("button", { name: /Slack/ }));
    expect(screen.getByText(/Slack isn't connected in the Inspector/)).toBeVisible();
    expect(listTools).not.toHaveBeenCalled();
  });
});
