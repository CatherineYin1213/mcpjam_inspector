import { beforeEach, expect, it, vi } from "vitest";
import {
  loadStoredLocalComputerConsent,
  persistLocalComputerConsent,
} from "@/lib/local-computer-consent";
import { mintAgentSessionNonce } from "../agent-session-socket";
import { withLocalAgentConsent } from "../local-agent-consent";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session-token", () => ({ authFetch: request }));
vi.mock("@/lib/config", () => ({ HOSTED_MODE: false }));

const oldToken = "old-consent-token-0123456789";
const newToken = "new-consent-token-0123456789";
const nonce = "handshake-nonce-0123456789";
const response = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const rejected = () =>
  response({ error: "Local computer consent is required" }, 403);
const mint = (token: string | null) =>
  mintAgentSessionNonce({ projectId: "project", consentToken: token });

beforeEach(() => {
  request.mockReset();
  localStorage.clear();
  persistLocalComputerConsent({ token: oldToken, grantedAt: "test" });
});

it("renews a rotated capability and completes the same explicit connection action", async () => {
  request
    .mockResolvedValueOnce(rejected())
    .mockResolvedValueOnce(response({ token: newToken, grantedAt: "test" }))
    .mockResolvedValueOnce(response({ nonce }));
  expect(await withLocalAgentConsent(mint)).toBe(nonce);
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/api/mcp/agent-sessions/token",
    "/api/mcp/computers/local-consent/grant",
    "/api/mcp/agent-sessions/token",
  ]);
  expect(request.mock.calls[2][1].headers["X-MCPJam-Local-Consent"]).toBe(
    newToken,
  );
});

it("does not discard a newer grant when an older handshake is rejected", async () => {
  request
    .mockImplementationOnce(async () => {
      persistLocalComputerConsent({ token: newToken, grantedAt: "test" });
      return rejected();
    })
    .mockResolvedValueOnce(response({ nonce }));
  expect(await withLocalAgentConsent(mint)).toBe(nonce);
  expect(loadStoredLocalComputerConsent()?.token).toBe(newToken);
  expect(request).toHaveBeenCalledTimes(2);
});

it("bounds consent recovery to one retry", async () => {
  request
    .mockResolvedValueOnce(rejected())
    .mockResolvedValueOnce(response({ token: newToken, grantedAt: "test" }))
    .mockResolvedValueOnce(rejected());
  await expect(withLocalAgentConsent(mint)).rejects.toThrow(
    "Local computer consent is required",
  );
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not renew consent on an unrelated connection failure", async () => {
  request.mockResolvedValueOnce(
    response({ error: "Service unavailable" }, 503),
  );
  await expect(withLocalAgentConsent(mint)).rejects.toThrow(
    "Service unavailable",
  );
  expect(request).toHaveBeenCalledOnce();
  expect(loadStoredLocalComputerConsent()?.token).toBe(oldToken);
});

it("does not renew or reconnect after the selected client changes", async () => {
  let current = true;
  request.mockImplementationOnce(async () => {
    current = false;
    return rejected();
  });
  await expect(withLocalAgentConsent(mint, () => current)).rejects.toThrow(
    "selected client changed",
  );
  expect(request).toHaveBeenCalledOnce();
});

it("shares a replacement grant between simultaneous client connection actions", async () => {
  request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.endsWith("/grant"))
      return response({ token: newToken, grantedAt: "test" });
    const token = new Headers(init?.headers).get("X-MCPJam-Local-Consent");
    return token === oldToken ? rejected() : response({ nonce });
  });
  expect(
    await Promise.all([
      withLocalAgentConsent(mint),
      withLocalAgentConsent(mint),
    ]),
  ).toEqual([nonce, nonce]);
  expect(
    request.mock.calls.filter(([path]) => path.endsWith("/grant")),
  ).toHaveLength(1);
});

it("carries consent rejection through socket startup so a first send can recover", async () => {
  const { AgentSessionSocket } = await import("../agent-session-socket");
  const { AgentSessionsStore } = await import("../agent-sessions-store");
  const { prepareLocalAgent } = await import("../prepare-local-agent");
  const { CODEX_AGENT } = await import("../local-agents");
  const { FakeAgentWebSocket, fakeWsFactory } = await import("./fake-agent-ws");
  FakeAgentWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeAgentWebSocket);
  request
    .mockResolvedValueOnce(rejected())
    .mockResolvedValueOnce(response({ token: newToken, grantedAt: "test" }))
    .mockResolvedValueOnce(response({ nonce }));
  const store = new AgentSessionsStore(
    "project",
    (options) =>
      new AgentSessionSocket({
        ...options,
        baseUrl: "ws://inspector.test",
        wsFactory: fakeWsFactory,
      }),
  );
  try {
    const pending = withLocalAgentConsent((token) =>
      prepareLocalAgent({
        agent: CODEX_AGENT,
        projectId: "project",
        consentToken: token,
        store,
        sessionId: null,
        choices: {},
        mcpServers: [],
        isCurrent: () => true,
        onSession: vi.fn(),
      }),
    );
    await vi.waitFor(() =>
      expect(FakeAgentWebSocket.instances).toHaveLength(1),
    );
    const ws = FakeAgentWebSocket.latest();
    ws.open();
    await vi.waitFor(() =>
      expect(
        ws.sent.filter((frame) => frame.payload.type === "list_agents"),
      ).toHaveLength(2),
    );
    ws.emit({
      sessionId: null,
      channel: "control",
      seq: 0,
      payload: {
        type: "agents",
        defaultWorkingDirectory: "/work",
        agents: [
          {
            id: "codex",
            displayName: "Codex",
            installed: true,
            installHint: "",
          },
        ],
      },
    });
    await vi.waitFor(() =>
      expect(
        ws.sent.some((frame) => frame.payload.type === "create_session"),
      ).toBe(true),
    );
    const create = ws.sent.find(
      (frame) => frame.payload.type === "create_session",
    );
    if (create?.payload.type !== "create_session")
      throw new Error("Expected session creation");
    ws.emit({
      sessionId: "session",
      channel: "control",
      seq: 0,
      payload: {
        type: "session_created",
        requestId: create.payload.requestId,
        session: {
          id: "session",
          cli: "codex",
          cwd: "/work/codex",
          state: "starting",
          createdAt: 1,
          updatedAt: 1,
          lastSeq: 0,
        },
      },
    });
    ws.emitEvent({
      type: "state_changed",
      sessionId: "session",
      seq: 1,
      at: 1,
      state: "running",
    });
    await pending;
    expect(request).toHaveBeenCalledTimes(3);
    expect(
      ws.sent.filter((frame) => frame.payload.type === "create_session"),
    ).toHaveLength(1);
    expect(ws.sent.some((frame) => frame.payload.type === "prompt")).toBe(
      false,
    );
  } finally {
    store.disconnect();
    vi.unstubAllGlobals();
  }
});
