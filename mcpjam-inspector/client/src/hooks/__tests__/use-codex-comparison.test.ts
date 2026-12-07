import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAgentSocket } from "@/lib/__tests__/helpers/agent-session-socket";
import { useCodexComparison } from "../use-codex-comparison";
import { persistLocalComputerConsent } from "@/lib/local-computer-consent";

vi.mock("@/lib/config", () => ({ HOSTED_MODE: false }));
const transport = vi.hoisted(() => ({ openSocket: vi.fn() }));
vi.mock("@/lib/agent-session-transport", () => ({
  mintAgentSessionNonce: async () => "test-nonce",
  openAgentSessionSocket: transport.openSocket,
  loadAgentSessionId: () => null,
  saveAgentSessionId: () => true,
}));

beforeEach(() => {
  vi.stubEnv("VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED", "true");
  persistLocalComputerConsent({
    token: "test-local-consent-token",
    grantedAt: "now",
  });
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
});

describe("local Codex comparison", () => {
  it("disconnects on cross-tab consent revocation even while the shared composer stays subscribed", async () => {
    const socket = new FakeAgentSocket();
    transport.openSocket.mockReturnValue(socket);
    const { result } = renderHook(() => useCodexComparison("revoked", true, 1));
    act(() => result.current.setEnabled(true));
    await act(() => result.current.client.connect());
    act(() => {
      socket.open();
      result.current.client.create("/work");
      socket.created();
    });
    expect(result.current.ready).toBe(true);
    const sendBeforeRevocation = result.current.send;
    act(() => {
      localStorage.removeItem("mcp-local-computer-consent-v1");
      window.dispatchEvent(
        new StorageEvent("storage", { key: "mcp-local-computer-consent-v1" }),
      );
      expect(
        sendBeforeRevocation({ text: "must not run", prependMessages: [] }),
      ).toBe(false);
    });
    expect(result.current.ready).toBe(false);
    expect(result.current.client.getSnapshot().connection).toBe("offline");
    expect(socket.readyState).toBe(3);
    expect(socket.frames.some((frame) => frame.payload.type === "prompt")).toBe(
      false,
    );
  });

  it("cannot be selected when the flag is off, the surface excludes local execution, or all panes are full", () => {
    vi.stubEnv("VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED", "false");
    const { result, rerender } = renderHook(
      ({ allowed, count }) => useCodexComparison("gates", allowed, count),
      { initialProps: { allowed: true, count: 1 } },
    );
    expect(result.current.available).toBe(false);
    vi.stubEnv("VITE_MCPJAM_LOCAL_AGENT_SESSIONS_ENABLED", "true");
    rerender({ allowed: false, count: 1 });
    expect(result.current.available).toBe(false);
    rerender({ allowed: true, count: 3 });
    act(() => result.current.setEnabled(true));
    expect(result.current.enabled).toBe(false);
  });

  it("refuses offline and attachment sends, then delivers shared text once and supports cancel and reset", async () => {
    const socket = new FakeAgentSocket();
    transport.openSocket.mockReturnValue(socket);
    const { result } = renderHook(() =>
      useCodexComparison("delivery", true, 1),
    );
    act(() => result.current.setEnabled(true));
    act(() =>
      expect(result.current.send({ text: "hello", prependMessages: [] })).toBe(
        false,
      ),
    );
    expect(result.current.notice).toContain("Couldn't send");
    await act(() => result.current.client.connect());
    act(() => {
      socket.open();
      result.current.client.create("/work");
      socket.created();
    });
    expect(result.current.ready).toBe(true);
    act(() =>
      expect(
        result.current.send({
          text: "attachment",
          prependMessages: [],
          files: [{ type: "file", mediaType: "text/plain", url: "test" }],
        }),
      ).toBe(false),
    );
    expect(socket.frames.some((frame) => frame.payload.type === "prompt")).toBe(
      false,
    );
    act(() =>
      expect(result.current.send({ text: "hello", prependMessages: [] })).toBe(
        true,
      ),
    );
    expect(result.current.busy).toBe(true);
    act(() =>
      expect(result.current.send({ text: "hello", prependMessages: [] })).toBe(
        false,
      ),
    );
    act(() => {
      socket.event(2, { type: "user_message", text: "hello" });
      result.current.client.control("cancel");
    });
    expect(socket.frames.at(-1)?.payload.type).toBe("cancel");
    act(() => {
      socket.event(3, { type: "turn_end", stopReason: "cancelled" });
      result.current.client.reset();
    });
    expect(result.current.ready).toBe(false);
    expect(result.current.client.getSnapshot().session).toBeNull();
    expect(
      socket.frames.filter((frame) => frame.payload.type === "prompt"),
    ).toHaveLength(1);
  });

  it("removing the selected local client stops its session and no longer sends local prompts", async () => {
    const socket = new FakeAgentSocket();
    transport.openSocket.mockReturnValue(socket);
    const { result } = renderHook(() =>
      useCodexComparison("removal", true, 1),
    );
    act(() => result.current.setEnabled(true));
    await act(() => result.current.client.connect());
    act(() => {
      socket.open();
      result.current.client.create("/work");
      socket.created();
    });
    act(() => result.current.setEnabled(false));
    expect(socket.frames.at(-1)?.payload.type).toBe("stop");
    expect(result.current.enabled).toBe(false);
    expect(
      result.current.send({ text: "cloud only", prependMessages: [] }),
    ).toBe(true);
    expect(socket.frames.some((frame) => frame.payload.type === "prompt")).toBe(
      false,
    );
  });
});
