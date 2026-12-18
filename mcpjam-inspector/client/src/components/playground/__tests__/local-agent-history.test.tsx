import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { persistLocalComputerConsent } from "@/lib/local-computer-consent";
import { FakeAgentWebSocket } from "@/lib/agent-sessions/__tests__/fake-agent-ws";
import { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import type { LocalAgentComparisonController } from "@/hooks/use-local-agent-comparison";
import { CODEX_AGENT, COPILOT_AGENT } from "@/lib/agent-sessions/local-agents";

const mint = vi.hoisted(() => vi.fn(async () => "n".repeat(32)));

vi.mock("@/lib/agent-sessions/agent-session-socket", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent-sessions/agent-session-socket")>()),
  mintAgentSessionNonce: mint,
}));

vi.mock("@/stores/preferences/preferences-provider", () => ({
  usePreferencesStore: (selector: (state: { themeMode: "light" | "dark" }) => unknown) =>
    selector({ themeMode: "light" }),
}));

import {
  LocalAgentSessionRows,
  openSavedLocalAgentSession,
  useLocalAgentSessions,
  type LocalAgentHistory,
} from "../local-agent-history";

let projectSeq = 0;

beforeEach(() => {
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
  persistLocalComputerConsent({ token: "c".repeat(32), grantedAt: "test" });
  vi.stubGlobal("WebSocket", FakeAgentWebSocket);
  projectSeq += 1;
});

afterEach(() => {
  vi.unstubAllGlobals();
  mint.mockClear();
});

function summary(id: string, cli: "codex" | "copilot", state: "running" | "stopped", updatedAt: number) {
  return { id, cli, cwd: "/tmp/mcpjam-work", state, createdAt: updatedAt, updatedAt, lastSeq: 2 };
}

function Rows({ history }: { history: LocalAgentHistory }) {
  const sessions = useLocalAgentSessions(history);
  return sessions ? <LocalAgentSessionRows sessions={sessions} /> : null;
}

function emitSessions(ws: FakeAgentWebSocket) {
  act(() => ws.open());
  act(() =>
    ws.emit({
      sessionId: null,
      channel: "control",
      seq: 0,
      payload: {
        type: "agents",
        defaultWorkingDirectory: "/tmp/mcpjam-work",
        agents: [],
        sessions: [
          summary("sess-old", "copilot", "stopped", Date.now() - 3 * 3_600_000),
          summary("sess-new", "codex", "running", Date.now()),
        ],
      },
    }),
  );
}

describe("LocalAgentSessionRows", () => {
  it("loads saved sessions on its own once this machine has access, newest first", async () => {
    const projectId = `proj-history-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    const open = vi.fn();
    render(<Rows history={{ projectId, store, open }} />);

    await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
    emitSessions(FakeAgentWebSocket.latest());

    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Codex sessionRunningnow",
      "Copilot session3h",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Copilot session/ }));
    expect(open).toHaveBeenCalledWith("copilot", "sess-old");
  });

  it("waits for a click before asking for local access", async () => {
    localStorage.clear();
    const projectId = `proj-history-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    render(<Rows history={{ projectId, store, open: vi.fn() }} />);

    expect(FakeAgentWebSocket.instances).toHaveLength(0);
    persistLocalComputerConsent({ token: "c".repeat(32), grantedAt: "test" });
    fireEvent.click(screen.getByRole("button", { name: "Show local sessions" }));
    await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
    emitSessions(FakeAgentWebSocket.latest());
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("openSavedLocalAgentSession", () => {
  function controller(agent: LocalAgentComparisonController["agent"], enabled: boolean) {
    return { agent, enabled, setSessionId: vi.fn() };
  }

  it("gives an unselected agent a pane, then points it at the session", () => {
    const codex = controller(CODEX_AGENT, false);
    const copilot = controller(COPILOT_AGENT, true);
    const setSelected = vi.fn();
    const agents = [codex, copilot];

    openSavedLocalAgentSession(agents, setSelected, "codex", "sess-1");
    expect(setSelected).toHaveBeenCalledWith(codex, true);
    expect(codex.setSessionId).toHaveBeenCalledWith("sess-1");

    openSavedLocalAgentSession(agents, setSelected, "copilot", "sess-2");
    expect(setSelected).toHaveBeenCalledTimes(1);
    expect(copilot.setSessionId).toHaveBeenCalledWith("sess-2");
  });
});
