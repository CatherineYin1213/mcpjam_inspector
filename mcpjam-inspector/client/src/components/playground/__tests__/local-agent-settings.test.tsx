import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AgentSessionSocket } from "@/lib/agent-sessions/agent-session-socket";
import { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import {
  FakeAgentWebSocket,
  fakeWsFactory,
} from "@/lib/agent-sessions/__tests__/fake-agent-ws";
import {
  CLAUDE_AGENT,
  CODEX_AGENT,
  COPILOT_AGENT,
} from "@/lib/agent-sessions/local-agents";
import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import { LocalAgentPane } from "../local-agent-pane";

vi.mock("@/stores/preferences/preferences-provider", () => ({
  usePreferencesStore: () => "light",
}));

const server: AgentMcpServer = {
  type: "http",
  name: "issues",
  url: "https://issues.test/mcp",
  headers: [],
};

async function openSettings(
  state: "running" | "stopped" | "crashed",
  agent = CODEX_AGENT,
) {
  const store = new AgentSessionsStore(
    "project",
    (options) => new AgentSessionSocket({ ...options, wsFactory: fakeWsFactory }),
  );
  FakeAgentWebSocket.instances = [];
  store.connect(async () => "n".repeat(32));
  await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
  const socket = FakeAgentWebSocket.latest();
  socket.open();
  socket.emit({
    sessionId: null,
    channel: "control",
    seq: 0,
    payload: {
      type: "agents",
      agents: [],
      sessions: ["alpha", "beta"].map((id) => ({
        id,
        cli: agent.cli,
        cwd: `/work/${id}`,
        state,
        createdAt: 1,
        updatedAt: 1,
        lastSeq: 0,
      })),
    },
  });
  render(
    <LocalAgentPane
      agent={agent}
      projectId="project"
      store={store}
      sharedComposer
      mcpServers={[server]}
      startChoices={{ model: "test-model" }}
    />,
  );
  fireEvent.click(screen.getByTestId("compare-pane-settings-trigger"));
  fireEvent.click(screen.getByRole("button", { name: /alpha/ }));
  return socket;
}

it.each([
  { state: "stopped", agent: CLAUDE_AGENT },
  { state: "crashed", agent: COPILOT_AGENT },
] as const)(
  "restores a $state session with selected servers without applying next-session choices",
  async ({ state, agent }) => {
    const socket = await openSettings(state, agent);
    expect(socket.sent.at(-1)?.sessionId).toBe("alpha");
    expect(socket.sent.at(-1)?.payload).toEqual({
      type: "resume",
      afterSeq: 0,
      connect: true,
      mcpServers: [server],
    });
  },
);

it("switches running sessions without restarting or carrying over settings drafts", async () => {
  const socket = await openSettings("running");
  fireEvent.change(screen.getByLabelText("Custom model id"), {
    target: { value: "alpha-draft" },
  });
  fireEvent.click(screen.getByText("Customize working folder"));
  fireEvent.change(screen.getByLabelText("Directory path"), {
    target: { value: "relative-alpha" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Start new session" }));
  expect(screen.getByRole("alert")).toHaveTextContent("absolute directory");

  fireEvent.click(screen.getByRole("button", { name: /beta/ }));
  expect(socket.sent.at(-1)?.payload).toEqual({ type: "resume", afterSeq: 0 });
  expect(screen.getByLabelText("Directory path")).toHaveValue("/work/beta");
  expect(screen.getByLabelText("Custom model id")).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});
