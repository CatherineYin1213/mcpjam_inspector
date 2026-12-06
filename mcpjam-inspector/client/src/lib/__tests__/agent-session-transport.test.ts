import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberAccessToken } from "../access-link";
import { persistLocalComputerConsent } from "../local-computer-consent";
import {
  mintAgentSessionNonce,
  openAgentSessionSocket,
  loadAgentSessionId,
  saveAgentSessionId,
} from "../agent-session-transport";
import { authFetch } from "../session-token";

vi.mock("@/lib/config", () => ({ HOSTED_MODE: false }));
vi.mock("@/lib/apis/web/context", () => ({
  getApiAuthorizationHeader: vi.fn(async () => "Bearer account-token"),
  resetTokenCache: vi.fn(),
  shouldRetryApiAuth401: vi.fn(() => false),
}));
vi.mock("@/lib/convex-site-url", () => ({ getConvexSiteUrl: () => null }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

describe("agent session handshake", () => {
  beforeEach(() => {
    rememberAccessToken("local-session");
    persistLocalComputerConsent({
      token: "local-consent-capability",
      grantedAt: "now",
    });
    vi.mocked(fetch)
      .mockReset()
      .mockResolvedValue(
        new Response(JSON.stringify({ nonce: "single-use-test-nonce" })),
      );
  });
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends both credentials and consent to mint a project-bound nonce", async () => {
    expect(await mintAgentSessionNonce("project-1")).toBe(
      "single-use-test-nonce",
    );
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain("/api/mcp/agent-sessions/token");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer account-token");
    expect(headers.get("X-MCP-Session-Auth")).toBe("Bearer local-session");
    expect(headers.get("X-MCPJam-Local-Consent")).toBe(
      "local-consent-capability",
    );
    expect(JSON.parse(String(init?.body))).toEqual({ projectId: "project-1" });
  });

  it.each([
    "https://example.com/api/mcp/agent-sessions/token",
    "/api/mcp/agent-sessions/token-other",
  ])("does not send account credentials to %s", async (url) => {
    await authFetch(url);
    expect(
      new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get(
        "Authorization",
      ),
    ).toBeNull();
  });

  it("keeps the nonce in the WebSocket subprotocol, out of the URL", () => {
    const opened: { url: string; protocols: string[] }[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: string, protocols: string[]) {
          opened.push({ url, protocols });
        }
      },
    );
    openAgentSessionSocket("secret-nonce");
    expect(opened[0].url).toMatch(/\/api\/web\/agent-sessions$/);
    expect(opened[0].url).not.toContain("secret-nonce");
    expect(opened[0].protocols).toEqual(["secret-nonce"]);
  });

  it("reports disabled sessions without reflecting an untrusted response body", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response("sensitive diagnostic", { status: 404 }),
    );
    await expect(mintAgentSessionNonce("project")).rejects.toMatchObject({
      code: "404",
    });
  });

  it("keeps only a project-scoped recovery ID after closing a tab", () => {
    expect(saveAgentSessionId("project-1", "s1")).toBe(true);
    sessionStorage.clear();
    expect(loadAgentSessionId("project-1")).toBe("s1");
    expect(loadAgentSessionId("other-project")).toBeNull();
    expect(localStorage.getItem("mcpjam-local-codex-session:project-1")).toBe(
      "s1",
    );
    expect(saveAgentSessionId("project-1", null)).toBe(true);
    expect(loadAgentSessionId("project-1")).toBeNull();
  });

  it("migrates an old tab-scoped reference and prefers an already saved durable reference", () => {
    const key = "mcpjam-local-codex-session:project-1";
    sessionStorage.setItem(key, "old-session");
    expect(loadAgentSessionId("project-1")).toBe("old-session");
    expect(
      saveAgentSessionId("project-1", loadAgentSessionId("project-1")),
    ).toBe(true);
    expect(sessionStorage.getItem(key)).toBeNull();
    sessionStorage.setItem(key, "stale-session");
    expect(loadAgentSessionId("project-1")).toBe("old-session");
    expect(saveAgentSessionId("project-1", null)).toBe(true);
    expect(loadAgentSessionId("project-1")).toBeNull();
  });

  it("reports a failed durable write rather than claiming the reference was saved", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(saveAgentSessionId("project-1", "s1")).toBe(false);
    expect(loadAgentSessionId("project-1")).toBeNull();
  });
});
