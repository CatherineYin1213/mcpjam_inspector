import { TooltipProvider } from "@mcpjam/design-system/tooltip";
import type { ReactElement, ReactNode } from "react";
import { PreferencesStoreProvider } from "@/stores/preferences/preferences-provider";
import {
  act,
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSessionClient } from "@/lib/agent-session-client";
import { AgentConnectionError } from "@/lib/agent-session-transport";
import { FakeAgentSocket } from "@/lib/__tests__/helpers/agent-session-socket";
import { ConnectedCodexPane } from "../codex-pane";
import * as timeline from "@/lib/agent-session-timeline";
import * as raw from "@/lib/agent-session-raw";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: ({ children }: { children: ReactNode }) => <PreferencesStoreProvider><TooltipProvider>{children}</TooltipProvider></PreferencesStoreProvider> });
afterEach(() => vi.restoreAllMocks());

describe("Codex pane", () => {
  it("preselects the MCPJam workspace and keeps custom paths in an expandable setting", async () => {
    const user = userEvent.setup();
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", { mintNonce: async () => "nonce", openSocket: () => socket });
    render(<ConnectedCodexPane projectId="project" client={client} onRenewConsent={vi.fn()} sharedComposer />);
    expect(within(screen.getByRole("region", { name: "Codex session" })).getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
    await act(() => client.connect());
    act(() => socket.open("/mcpjam/workspaces/project"));
    await user.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    expect(screen.getByLabelText("Working folder")).toHaveValue("/mcpjam/workspaces/project");
    expect(screen.getByLabelText("Working folder")).not.toBeVisible();
    await user.click(screen.getByText("Customize working folder"));
    await user.clear(screen.getByLabelText("Working folder"));
    await user.type(screen.getByLabelText("Working folder"), "/my-repository");
    expect(screen.getByText("Custom folder")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use MCPJam default" }));
    await user.click(screen.getByRole("button", { name: "Start session", exact: true }));
    expect(socket.frames.at(-1)?.payload).toMatchObject({ type: "create_session", cwd: "/mcpjam/workspaces/project" });
  });

  it("guides connection from the chat and manages the current session without restarting on details", async () => {
    const user = userEvent.setup();
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce", openSocket: () => socket,
    });
    render(<ConnectedCodexPane projectId="project" client={client} onRenewConsent={vi.fn()} sharedComposer />);
    const chat = within(screen.getByLabelText("Codex chat"));
    await user.click(chat.getByRole("button", { name: "Connect Codex" }));
    expect(screen.getByRole("status")).toHaveTextContent("Connecting");
    await act(async () => socket.open());
    await user.click(chat.getByRole("button", { name: "Set up Codex session" }));
    expect(screen.getByText(/A Git repository is optional/)).toBeVisible();
    await user.click(screen.getByText("Customize working folder"));
    await user.type(screen.getByLabelText("Working folder"), "/work");
    await user.click(screen.getByRole("button", { name: "Start session", exact: true }));
    act(() => socket.created());
    await user.click(screen.getByRole("button", { name: "Close pane settings" }));
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    await user.click(screen.getByRole("button", { name: "Codex session actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Session details" }));
    expect(screen.getByLabelText("Working folder")).toHaveValue("/work");
    await user.click(screen.getByRole("button", { name: "Close pane settings" }));
    expect(socket.frames.filter((frame) => frame.payload.type === "create_session")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Codex session actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    expect(socket.frames.at(-1)?.payload.type).toBe("stop");
    expect(screen.getByRole("status")).toHaveTextContent("Disconnecting");
    act(() => socket.event(2, { type: "state_changed", state: "stopped" }));
    expect(screen.getByRole("status")).toHaveTextContent("Disconnected");
    await user.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    expect(screen.getByLabelText("Working folder")).toBeEnabled();
    expect(screen.getByLabelText("Working folder")).toHaveValue("/work");
  });

  it("requires a folder, renders the real permission options, and restores send after cancellation", async () => {
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
    });
    render(
      <ConnectedCodexPane
        projectId="project"
        onRenewConsent={vi.fn()}
        client={client}
      />,
    );
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-destructive");
    fireEvent.click(
      within(screen.getByLabelText("Codex chat")).getByRole("button", { name: "Connect Codex", exact: true }),
    );
    await waitFor(() =>
      expect(client.getSnapshot().connection).toBe("connecting"),
    );
    await act(async () => socket.open());
    fireEvent.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(screen.getByText(/Enter the absolute path/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Working folder"), {
      target: { value: "/work" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    act(() => socket.created());
    expect(screen.getByText("Send a message to start this session.")).toBeVisible();
    expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-success");
    fireEvent.click(screen.getByRole("button", { name: "Close pane settings" }));
    expect(screen.queryByLabelText("Working folder")).not.toBeInTheDocument();
    expect(screen.getByText("/work")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    expect(screen.getByLabelText("Working folder")).toHaveValue("/work");
    expect(screen.getByLabelText("Working folder")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Close pane settings" }));
    fireEvent.change(screen.getByLabelText("Message Codex"), {
      target: { value: "read a file" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    act(() => {
      socket.event(2, { type: "user_message", text: "read a file" });
      socket.event(3, {
        type: "tool_call",
        toolCallId: "tool1",
        title: "Read fixture",
        status: "in_progress",
      });
      socket.event(4, {
        type: "permission_request",
        requestId: "permission1",
        toolCallId: "tool1",
        title: "Read fixture?",
        options: [
          { optionId: "deny-this", name: "Reject once", kind: "reject_once" },
          { optionId: "allow-this", name: "Allow once", kind: "allow_once" },
        ],
      });
    });
    expect(screen.getByText("Read fixture?")).toBeTruthy();
    expect(screen.getByRole("status")).toHaveTextContent("Needs approval");
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-warning");
    fireEvent.click(screen.getByRole("button", { name: "Reject once" }));
    expect(socket.frames.at(-1)?.payload).toMatchObject({
      type: "approval_decision",
      outcome: { optionId: "deny-this" },
    });
    act(() =>
      socket.event(5, {
        type: "permission_resolved",
        requestId: "permission1",
        outcome: { outcome: "selected", optionId: "deny-this" },
      }),
    );
    expect(screen.queryByRole("button", { name: "Reject once" })).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Working");
    expect(screen.getByRole("button", { name: "Stop response" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel response" }));
    act(() => socket.event(6, { type: "turn_end", stopReason: "cancelled" }));
    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    fireEvent.change(screen.getByLabelText("Message Codex"), {
      target: { value: "try again" },
    });
    expect(
      screen.getByRole("button", { name: "Send" }).hasAttribute("disabled"),
    ).toBe(false);
    act(() => socket.event(7, { type: "state_changed", state: "stopped" }));
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-destructive");
    fireEvent.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    expect(screen.getByLabelText("Working folder")).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Working folder"), { target: { value: "/next-work" } });
    fireEvent.click(screen.getByRole("button", { name: "Close pane settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Pane settings for Codex" }));
    expect(screen.getByLabelText("Working folder")).toHaveValue("/next-work");
    expect(socket.frames.filter((frame) => frame.payload.type === "create_session")).toHaveLength(1);
  });

  it("follows the shared view mode without local tabs or restarting the session", async () => {
    const projectTimeline = vi.spyOn(timeline, "buildAgentSessionTimeline");
    const projectRaw = vi.spyOn(raw, "buildAgentSessionRaw");
    const socket = new FakeAgentSocket();
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
    });
    const props = { projectId: "project", client, onRenewConsent: vi.fn(), sharedComposer: true };
    const { rerender } = render(<ConnectedCodexPane {...props} viewMode="chat" />);
    await act(() => client.connect());
    act(() => { socket.open(); client.create("/work"); socket.created(); });
    expect(screen.getByText("Send a shared message to start this session.")).toBeVisible();
    act(() => {
      socket.event(2, { type: "user_message", text: "inspect file" });
      socket.event(3, { type: "agent_message_chunk", text: "Inspecting the file." });
      socket.event(4, { type: "permission_request", requestId: "p1", toolCallId: "t1", title: "Read file?", options: [{ optionId: "allow", name: "Allow once", kind: "allow_once" }] });
    });
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("Inspecting the file.")).toBeVisible();
    expect(projectTimeline).not.toHaveBeenCalled();
    expect(projectRaw).not.toHaveBeenCalled();
    rerender(<ConnectedCodexPane {...props} viewMode="timeline" />);
    expect(projectTimeline).toHaveBeenCalledOnce();
    expect(projectRaw).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Codex trace")).toBeVisible();
    expect(screen.getByRole("region", { name: /Trace timeline/ })).toBeVisible();
    expect(screen.getByTestId("trace-detail-pane")).toHaveTextContent("inspect file");
    expect(screen.queryByRole("button", { name: "Expand Prompt 1", exact: true })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Expand Codex", exact: true })).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Expand Codex", exact: true }));
    await waitFor(() => expect(within(screen.getByLabelText("Codex trace")).getByText("Read file?", { exact: true })).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: "Collapse Codex", exact: true }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Expand Codex", exact: true })).toBeVisible());
    expect(within(screen.getByLabelText("Codex trace")).getByText('User: "inspect file"')).toBeVisible();
    expect(screen.queryByLabelText("Codex chat")).toBeNull();
    rerender(<ConnectedCodexPane {...props} viewMode="raw" />);
    expect(projectRaw).toHaveBeenCalledOnce();
    expect(projectTimeline).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("Codex raw events")).toHaveTextContent("Inspecting the file.");
    expect(screen.getByLabelText("Codex raw events")).not.toHaveTextContent("permission_request");
    expect(screen.getByLabelText("Codex raw events")).not.toHaveTextContent("sessionId");
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(socket.frames.at(-1)?.payload.type).toBe("approval_decision");
    rerender(<ConnectedCodexPane {...props} viewMode="chat" />);
    expect(screen.getByText("Inspecting the file.")).toBeVisible();
    expect(client.getSnapshot().connection).toBe("connected");
    expect(socket.frames.filter((frame) => frame.payload.type === "create_session")).toHaveLength(1);
  });

  it("shows actionable auth failure, keeps the draft, and permits reconnection", async () => {
    const socket = new FakeAgentSocket();
    const mintNonce = vi
      .fn()
      .mockRejectedValueOnce(new AgentConnectionError("401"))
      .mockResolvedValue("nonce");
    const client = new AgentSessionClient("project", {
      mintNonce,
      openSocket: () => socket,
    });
    render(
      <ConnectedCodexPane
        projectId="project"
        onRenewConsent={vi.fn()}
        client={client}
      />,
    );
    fireEvent.change(screen.getByLabelText("Message Codex"), {
      target: { value: "keep my draft" },
    });
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-destructive");
    fireEvent.click(
      within(screen.getByLabelText("Codex chat")).getByRole("button", { name: "Connect Codex", exact: true }),
    );
    await screen.findByText(/Sign in to MCPJam, then reconnect/);
    expect(screen.getByDisplayValue("keep my draft")).toBeTruthy();
    expect(screen.getByRole("status").querySelector("[aria-hidden]")).toHaveClass("bg-destructive");
    fireEvent.click(
      within(screen.getByLabelText("Codex chat")).getByRole("button", { name: "Connect Codex", exact: true }),
    );
    await waitFor(() => expect(mintNonce).toHaveBeenCalledTimes(2));
    await act(async () => socket.open());
    expect(screen.getByText("Connected")).toBeTruthy();
  });

  it("shows a persistent recovery warning and retries saving without restarting the conversation", async () => {
    const socket = new FakeAgentSocket();
    const saveSession = vi.fn(() => false);
    const client = new AgentSessionClient("project", {
      mintNonce: async () => "nonce",
      openSocket: () => socket,
      saveSession,
    });
    render(
      <ConnectedCodexPane
        projectId="project"
        client={client}
        onRenewConsent={vi.fn()}
        sharedComposer
      />,
    );
    await act(() => client.connect());
    act(() => {
      socket.open();
      client.create("/work");
      socket.created();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't save the session reference",
    );
    act(() => {
      socket.event(2, { type: "user_message", text: "hello" });
      socket.event(3, { type: "agent_message_chunk", text: "Still here" });
      socket.event(4, { type: "turn_end", stopReason: "end_turn" });
    });
    expect(screen.getByText("Still here")).toBeVisible();
    expect(screen.getByRole("alert")).toBeVisible();
    saveSession.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Retry saving session" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      socket.frames.filter((frame) => frame.payload.type === "create_session"),
    ).toHaveLength(1);
  });
});
