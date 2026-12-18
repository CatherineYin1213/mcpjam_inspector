import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import { emptyAgentSessionView } from "@/lib/agent-sessions/agent-session-view";
import { LocalAgentToolsPane } from "../local-agent-tools-pane";

vi.mock("@/state/app-state-context", () => ({
  useSharedAppState: () => ({ servers: {} }),
}));

it("distinguishes a running session's servers from the next selection", () => {
  const store = new AgentSessionsStore("project");
  const view = emptyAgentSessionView("current");
  view.state = "running";
  view.attachedMcpServers = [{ name: "original", type: "http" }];
  vi.spyOn(store, "getSnapshot").mockReturnValue({
    ...store.getSnapshot(),
    sessions: { current: { view, summary: null } },
  });

  const pane = (name: string) => (
    <LocalAgentToolsPane
      localAgent={{
        agentLabel: "Codex",
        testIdPrefix: "codex",
        store,
        sessionId: "current",
        mcpServers: [
          { name, type: "http", url: "https://demo.test/mcp", headers: [] },
        ],
      }}
    />
  );
  const { rerender } = render(pane("replacement"));
  expect(screen.getByText("original")).toBeVisible();
  expect(screen.queryByText("replacement")).toBeNull();
  expect(screen.getByText(/Start a new session/)).toBeVisible();

  rerender(pane("original"));
  expect(screen.queryByText(/Start a new session/)).toBeNull();
});
