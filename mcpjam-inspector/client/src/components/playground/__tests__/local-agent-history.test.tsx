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

import { LocalAgentSessionsSection, openSavedLocalAgentSession } from "../local-agent-history";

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

describe("LocalAgentSessionsSection", () => {
  it("loads saved sessions on request, newest first, and opens the one clicked", async () => {
    const projectId = `proj-history-${projectSeq}`;
    const store = new AgentSessionsStore(projectId);
    const open = vi.fn();
    render(<LocalAgentSessionsSection history={{ projectId, store, open }} />);

    fireEvent.click(screen.getByRole("button", { name: "Show saved sessions" }));
    await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
    const ws = FakeAgentWebSocket.latest();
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

    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Codex sessionRunning · now",
      "Copilot session3h",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Copilot session/ }));
    expect(open).toHaveBeenCalledWith("copilot", "sess-old");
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
