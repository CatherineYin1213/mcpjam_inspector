import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emptyAgentSessionView } from "@/lib/agent-sessions/agent-session-view";

vi.mock("@/hooks/useAgentSessionsAvailable", () => ({
  useAgentSessionsAvailable: () => true,
}));

const installations = vi.hoisted(() => ({
  data: undefined as
    | { id: string; installed: boolean; installHint: string }[]
    | undefined,
}));
vi.mock("../use-local-agent-availability", () => ({
  useLocalAgentAvailability: () => ({
    data: installations.data,
    error: null,
    refetch: vi.fn(),
  }),
}));

const authorize = vi.hoisted(() => vi.fn(async () => "consent-token"));
vi.mock("@/lib/agent-sessions/local-agent-consent", () => ({
  ensureLocalAgentConsent: authorize,
  withLocalAgentConsent: async (action: (token: string) => Promise<void>) =>
    action(await authorize()),
}));

const startup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agent-sessions/prepare-local-agent", async (original) => ({
  ...await original<typeof import("@/lib/agent-sessions/prepare-local-agent")>(),
  prepareLocalAgent: startup,
}));

import { useLocalAgents } from "../use-local-agents";

beforeEach(() => {
  installations.data = undefined;
  localStorage.clear();
  startup.mockReset();
  authorize.mockClear();
});

describe("useLocalAgents", () => {
  it("offers Codex, Copilot, Claude Code and Antigravity, selected independently", () => {
    const { result } = renderHook(() => useLocalAgents("p1", true, 0));
    expect(result.current.agents.map((local) => local.agent.label)).toEqual([
      "Codex",
      "Copilot",
      "Claude Code",
      "Antigravity",
    ]);
    expect(result.current.enabled).toBe(false);

    act(() => result.current.agents[2]!.setEnabled(true));
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "claude-code",
    ]);
    expect(result.current.enabled).toBe(true);
  });

  it("lists the active agents in the order the user dragged them into", () => {
    const { result } = renderHook(() => useLocalAgents("ordered", true, 0));
    act(() => result.current.agents[0]!.setEnabled(true));
    act(() => result.current.agents[2]!.setEnabled(true));
    act(() => result.current.reorder(["local:claude-code", "local:codex"]));
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "claude-code",
      "codex",
    ]);
    expect(result.current.ordered.map((local) => local.agent.cli)).toEqual([
      "claude-code",
      "codex",
      "copilot",
      "antigravity",
    ]);
    // The cap still counts in the fixed order.
    expect(result.current.agents.map((local) => local.agent.cli)).toEqual([
      "codex",
      "copilot",
      "claude-code",
      "antigravity",
    ]);
  });

  it("keeps each project's selection and each agent's selection apart", () => {
    const first = renderHook(() => useLocalAgents("p1", true, 0));
    act(() => first.result.current.agents[2]!.setEnabled(true));
    const other = renderHook(() => useLocalAgents("p2", true, 0));
    expect(other.result.current.enabled).toBe(false);
    expect(first.result.current.agents[0]!.enabled).toBe(false);
  });

  it("never lets the grid hold more than three panes", () => {
    const { result } = renderHook(() => useLocalAgents("p1", true, 2));
    act(() => result.current.agents[0]!.setEnabled(true));
    act(() => result.current.agents[1]!.setEnabled(true));
    // Two panes already exist, so only the first agent fits.
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "codex",
    ]);
  });

  it("selects each installed agent until the user picks for the project", () => {
    installations.data = [
      { id: "codex", installed: true, installHint: "" },
      { id: "copilot", installed: false, installHint: "Install Copilot." },
      { id: "claude-code", installed: true, installHint: "" },
    ];
    const { result } = renderHook(() => useLocalAgents("defaults", true, 0));
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "codex",
      "claude-code",
    ]);

    act(() => result.current.agents[0]!.setEnabled(false));
    expect(result.current.active.map((local) => local.agent.cli)).toEqual([
      "claude-code",
    ]);
  });

  it("keeps an agent the cap held back off when the user turns another one off", () => {
    installations.data = [
      { id: "codex", installed: true, installHint: "" },
      { id: "copilot", installed: true, installHint: "" },
      { id: "claude-code", installed: true, installHint: "" },
      { id: "antigravity", installed: true, installHint: "" },
    ];
    const { result } = renderHook(() => useLocalAgents("capped-default", true, 0));
    const cli = () => result.current.active.map((local) => local.agent.cli);
    expect(cli()).toEqual(["codex", "copilot", "claude-code"]);

    act(() => result.current.agents[0]!.setEnabled(false));
    expect(cli()).toEqual(["copilot", "claude-code"]);

    act(() => result.current.agents[0]!.setEnabled(true));
    expect(cli()).toEqual(["codex", "copilot", "claude-code"]);
  });

  it("offers nothing when local agents are not allowed", () => {
    const { result } = renderHook(() => useLocalAgents("p1", false, 0));
    expect(result.current.available).toBe(false);
    expect(result.current.enabled).toBe(false);
  });


});

it("starts the agents selected by default when the user sends", async () => {
  startup.mockResolvedValue(undefined);
  installations.data = [
    { id: "codex", installed: true, installHint: "" },
    { id: "copilot", installed: true, installHint: "" },
    { id: "claude-code", installed: false, installHint: "Install Claude Code." },
  ];
  const { result } = renderHook(() => useLocalAgents("default-send", true, 0));
  await act(async () => {
    const ready = await result.current.prepare([], () => true);
    expect(ready.map((agent) => agent.agent.cli)).toEqual(["codex", "copilot"]);
  });
  expect(startup).toHaveBeenCalledTimes(2);
});

it("prepares available clients even when another needs login", async () => {
  startup.mockImplementation(async ({ agent }: { agent: { cli: string } }) => {
    if (agent.cli === "copilot") throw new Error("Authentication required");
  });
  const { result } = renderHook(() => useLocalAgents("partial-start", true, 0));
  act(() => {
    result.current.agents[0]!.setEnabled(true);
    result.current.agents[1]!.setEnabled(true);
  });
  await act(async () => {
    const ready = await result.current.prepare([], () => true);
    expect(ready.map((agent) => agent.agent.cli)).toEqual(["codex"]);
  });
  expect(result.current.notices.join(" ")).toContain("copilot login");
  expect(result.current.busy).toBe(false);
});

it("coalesces duplicate startup requests for one client", async () => {
  let finish: (() => void) | undefined;
  startup.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  const { result } = renderHook(() => useLocalAgents("single-start", true, 0));
  act(() => result.current.agents[0]!.setEnabled(true));
  await act(async () => {
    const first = result.current.prepare([], () => true);
    const second = result.current.prepare([], () => true);
    await Promise.resolve();
    expect(startup).toHaveBeenCalledTimes(1);
    finish?.();
    await Promise.all([first, second]);
  });
});

it("authorizes local access when the user selects a client", () => {
  const { result } = renderHook(() => useLocalAgents("authorize-on-select", true, 0));
  act(() => result.current.agents[0]!.setEnabled(true));
  expect(authorize).toHaveBeenCalledOnce();
});

it.each(["stop", "clear"] as const)("releases startup on %s and ignores a late session after retry", async (action) => {
  let finish!: () => void;
  startup.mockImplementationOnce(async ({ onSession }) => {
    await new Promise<void>((resolve) => { finish = resolve; });
    onSession("cancelled");
  });
  startup.mockImplementationOnce(async ({ onSession }) => onSession("retry"));
  const { result } = renderHook(() => useLocalAgents("cancel-start", true, 0));
  act(() => result.current.agents[0]!.setEnabled(true));
  const stop = vi.spyOn(result.current.active[0]!.store, "stop").mockImplementation(() => {});
  let first!: ReturnType<typeof result.current.prepare>;
  await act(async () => { first = result.current.prepare([], () => true); });
  expect(result.current.busy).toBe(true);
  act(() => result.current[action]());
  expect(result.current.busy).toBe(false);
  await act(async () => {
    expect(await result.current.prepare([], () => true)).toHaveLength(1);
    finish();
    expect(await first).toEqual([]);
  });
  expect(result.current.active[0]!.sessionId).toBe("retry");
  expect(stop).toHaveBeenCalledWith("cancelled");
  stop.mockRestore();
});

it("does not start inactive local clients for a targeted send", async () => {
  startup.mockResolvedValue(undefined);
  const { result } = renderHook(() => useLocalAgents("targeted-start", true, 0));
  act(() => {
    result.current.agents[0]!.setEnabled(true);
    result.current.agents[1]!.setEnabled(true);
  });
  await act(async () => {
    const prepared = await result.current.prepare([], () => true, ["local:codex"]);
    expect(prepared.map((entry) => entry.agent.cli)).toEqual(["codex"]);
  });
  expect(startup).toHaveBeenCalledTimes(1);
  expect(startup).toHaveBeenCalledWith(
    expect.objectContaining({ agent: expect.objectContaining({ cli: "codex" }) }),
  );
});

it("clears the active session without removing its client or saved transcript", () => {
  const { result } = renderHook(() => useLocalAgents("clear-chat", true, 0));
  const { store, setEnabled, setSessionId } = result.current.agents[0]!;
  const view = emptyAgentSessionView("saved");
  view.state = "running";
  view.items.push({ kind: "user", key: "1", text: "Keep this in history", at: 1_000 });
  const snapshot = vi.spyOn(store, "getSnapshot").mockReturnValue({
    ...store.getSnapshot(),
    sessions: { saved: { view, summary: null } },
  });
  const stop = vi.spyOn(store, "stop").mockImplementation(() => {});
  act(() => {
    setEnabled(true);
    setSessionId("saved");
  });
  act(() => result.current.clear());
  expect(stop).toHaveBeenCalledWith("saved");
  expect(result.current.active[0]!.sessionId).toBeNull();
  expect(store.getSnapshot().sessions.saved?.view.items[0]).toMatchObject({
    text: "Keep this in history",
  });
  stop.mockRestore();
  snapshot.mockRestore();
});

it("shows the message at once and hands it to each client as it comes up", async () => {
  let finishSlow!: () => void;
  startup.mockImplementation(({ agent }: { agent: { cli: string } }) =>
    agent.cli === "copilot"
      ? new Promise<void>((resolve) => { finishSlow = resolve; })
      : Promise.resolve(),
  );
  const { result } = renderHook(() => useLocalAgents("ready-first", true, 0));
  act(() => {
    result.current.agents[0]!.setEnabled(true);
    result.current.agents[1]!.setEnabled(true);
  });
  const readyOrder: string[] = [];
  let prepared!: ReturnType<typeof result.current.prepare>;
  await act(async () => {
    prepared = result.current.prepare([], () => true, undefined, {
      text: "hi",
      onReady: (agent) => readyOrder.push(agent.agent.cli),
    });
    await Promise.resolve();
  });
  expect(result.current.active.map((agent) => agent.pendingPrompt?.text))
    .toEqual(["hi", "hi"]);
  expect(readyOrder).toEqual(["codex"]);
  await act(async () => {
    finishSlow();
    await prepared;
  });
  expect(readyOrder).toEqual(["codex", "copilot"]);
});

it("drops the pending message when a client cannot start", async () => {
  startup.mockRejectedValue(new Error("Authentication required"));
  const { result } = renderHook(() => useLocalAgents("pending-fail", true, 0));
  act(() => result.current.agents[0]!.setEnabled(true));
  await act(async () => {
    await result.current.prepare([], () => true, undefined, {
      text: "hi",
      onReady: () => {},
    });
  });
  expect(result.current.active[0]!.pendingPrompt).toBeNull();
});
