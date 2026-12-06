import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FakeAgentWebSocket } from "@/lib/agent-sessions/__tests__/fake-agent-ws";

const mint = vi.hoisted(() => vi.fn(async () => "n".repeat(32)));
vi.mock(
  "@/lib/agent-sessions/agent-session-socket",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/agent-sessions/agent-session-socket")
    >()),
    mintAgentSessionNonce: mint,
  }),
);

import { AgentSessionsPanel } from "../AgentSessionsPanel";

let projectSeq = 0;

beforeEach(() => {
  FakeAgentWebSocket.instances = [];
  localStorage.clear();
  vi.stubGlobal("WebSocket", FakeAgentWebSocket);
  projectSeq += 1;
});
afterEach(() => {
  vi.unstubAllGlobals();
  mint.mockClear();
});

async function connect(projectId: string) {
  render(
    <AgentSessionsPanel
      projectId={projectId}
      consentGranted
      consentToken="consent-tok"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await vi.waitFor(() => expect(FakeAgentWebSocket.instances).toHaveLength(1));
  const ws = FakeAgentWebSocket.latest();
  act(() => ws.open());
  return ws;
}

describe("AgentSessionsPanel", () => {
  it("points at the Computer tab before this machine is authorized", () => {
    render(
      <AgentSessionsPanel
        projectId="p"
        consentGranted={false}
        consentToken={null}
      />,
    );
    expect(screen.getByTestId("agent-sessions-unconsented")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
  });

  it("connects only when asked, with a nonce minted for the project", async () => {
    const projectId = `proj-${projectSeq}`;
    const ws = await connect(projectId);
    expect(mint).toHaveBeenCalledWith({
      projectId,
      consentToken: "consent-tok",
    });
    expect(ws.protocols).toEqual(["n".repeat(32)]);
  });

  it("starts a session, answers its permission request and sends a prompt", async () => {
    const ws = await connect(`proj-${projectSeq}`);
    act(() =>
      ws.emit({
        sessionId: null,
        channel: "control",
        seq: 0,
        payload: {
          type: "agents",
          agents: [
            {
              id: "claude-code",
              displayName: "Claude Code",
              installed: true,
              installHint: "",
            },
            {
              id: "codex",
              displayName: "Codex",
              installed: false,
              installHint: "npm i codex-acp",
            },
          ],
        },
      }),
    );

    fireEvent.change(screen.getByLabelText("Folder"), {
      target: { value: "relative/path" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Folder"), {
      target: { value: "/work/app" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const create = ws.sent.at(-1);
    expect(create?.payload).toMatchObject({
      type: "create_session",
      cli: "claude-code",
      cwd: "/work/app",
    });
    const requestId =
      create?.payload.type === "create_session" ? create.payload.requestId : "";
    await act(async () =>
      ws.emit({
        sessionId: "s1",
        channel: "control",
        seq: 0,
        payload: {
          type: "session_created",
          requestId,
          session: {
            id: "s1",
            cli: "claude-code",
            cwd: "/work/app",
            state: "starting",
            createdAt: 1,
            updatedAt: 1,
            lastSeq: 0,
          },
        },
      }),
    );

    act(() => {
      ws.emitEvent({
        type: "state_changed",
        state: "running",
        sessionId: "s1",
        seq: 1,
        at: 1,
      });
      ws.emitEvent({
        type: "permission_request",
        requestId: "r1",
        toolCallId: "t1",
        title: "Run npm test",
        options: [
          { optionId: "yes", name: "Allow once", kind: "allow_once" },
          { optionId: "no", name: "Reject", kind: "reject_once" },
        ],
        sessionId: "s1",
        seq: 2,
        at: 2,
      });
    });
    expect(screen.getByText("Run npm test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(ws.sent.at(-1)).toMatchObject({
      sessionId: "s1",
      channel: "approval",
      payload: {
        type: "approval_decision",
        requestId: "r1",
        outcome: { outcome: "selected", optionId: "yes" },
      },
    });

    const prompt = screen.getByLabelText("Prompt");
    fireEvent.change(prompt, { target: { value: "fix the test" } });
    fireEvent.keyDown(prompt, { key: "Enter" });
    expect(ws.sent.at(-1)).toMatchObject({
      sessionId: "s1",
      channel: "chat",
      payload: { type: "prompt", text: "fix the test" },
    });
  });

  it("shows Claude Code settings, cycles the mode and completes slash commands", async () => {
    const ws = await connect(`proj-${projectSeq}`);
    act(() =>
      ws.emit({
        sessionId: null,
        channel: "control",
        seq: 0,
        payload: {
          type: "agents",
          agents: [
            { id: "claude-code", displayName: "Claude Code", installed: true, installHint: "" },
          ],
        },
      }),
    );
    fireEvent.change(screen.getByLabelText("Folder"), {
      target: { value: "/work/app" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const create = ws.sent.at(-1);
    const requestId =
      create?.payload.type === "create_session" ? create.payload.requestId : "";
    await act(async () =>
      ws.emit({
        sessionId: "s1",
        channel: "control",
        seq: 0,
        payload: {
          type: "session_created",
          requestId,
          session: {
            id: "s1",
            cli: "claude-code",
            cwd: "/work/app",
            state: "starting",
            createdAt: 1,
            updatedAt: 1,
            lastSeq: 0,
          },
        },
      }),
    );
    const at = { sessionId: "s1", at: 1 };
    act(() => {
      ws.emitEvent({ ...at, seq: 1, type: "state_changed", state: "running" });
      ws.emitEvent({
        ...at,
        seq: 2,
        type: "session_config",
        options: [
          {
            type: "select",
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "default",
            options: [
              { value: "default", name: "Default" },
              { value: "sonnet", name: "Sonnet" },
            ],
          },
          {
            type: "select",
            id: "mode",
            name: "Mode",
            category: "mode",
            currentValue: "default",
            options: [
              { value: "default", name: "Manual" },
              { value: "acceptEdits", name: "Accept edits" },
            ],
          },
        ],
      });
      ws.emitEvent({
        ...at,
        seq: 3,
        type: "available_commands",
        commands: [
          { name: "review", description: "Review a pull request" },
          { name: "compact", description: "Compact the conversation" },
        ],
      });
      ws.emitEvent({ ...at, seq: 4, type: "usage", used: 22_400, size: 1_000_000 });
      ws.emitEvent({
        ...at,
        seq: 5,
        type: "tool_call",
        toolCallId: "t1",
        title: "ls",
        status: "completed",
        toolName: "Bash",
        rawInput: { command: "ls -la" },
      });
      ws.emitEvent({
        ...at,
        seq: 6,
        type: "tool_call_update",
        toolCallId: "t1",
        diffs: [{ path: "/work/app/a.txt", oldText: "old", newText: "new" }],
      });
    });

    expect(screen.getByTestId("agent-config-model")).toBeTruthy();
    expect(screen.getByTestId("agent-usage").textContent).toContain("22.4k/1M");
    expect(screen.getByText("Bash")).toBeTruthy();
    expect(screen.getByText("(ls -la)")).toBeTruthy();
    expect(screen.getByTestId("agent-tool-diff").textContent).toContain("a.txt");

    const prompt = screen.getByLabelText("Prompt");
    fireEvent.keyDown(prompt, { key: "Tab", shiftKey: true });
    expect(ws.sent.at(-1)).toMatchObject({
      sessionId: "s1",
      channel: "control",
      payload: { type: "set_config_option", configId: "mode", value: "acceptEdits" },
    });

    fireEvent.change(prompt, { target: { value: "/re" } });
    expect(screen.getByTestId("agent-command-menu").textContent).toContain("/review");
    fireEvent.keyDown(prompt, { key: "Enter" });
    expect((prompt as HTMLTextAreaElement).value).toBe("/review ");
    fireEvent.keyDown(prompt, { key: "Enter" });
    expect(ws.sent.at(-1)).toMatchObject({
      payload: { type: "prompt", text: "/review" },
    });
  });

  it("offers Reconnect with the server's reason after the socket closes", async () => {
    const ws = await connect(`proj-${projectSeq}`);
    act(() =>
      ws.close(4503, "Local agent sessions are turned off on this server."),
    );
    expect(
      screen.getByText("Local agent sessions are turned off on this server."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
  });
});
