import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "mcpjam-local-agent-auth-"));
vi.mock("node:os", async () => {
  const actual = await vi.importActual<typeof import("node:os")>("node:os");
  return { ...actual, homedir: () => scratch };
});

const config = vi.hoisted(() => ({ hosted: false, agents: true, computer: true }));
vi.mock("../../../config.js", async () => {
  const actual = await vi.importActual<typeof import("../../../config.js")>("../../../config.js");
  return {
    ...actual,
    get HOSTED_MODE() { return config.hosted; },
    get LOCAL_AGENT_SESSIONS_ENABLED() { return config.agents; },
    get LOCAL_COMPUTER_ENABLED() { return config.computer; },
  };
});

import computers from "../computers.js";
import agentSessions from "../agent-sessions.js";
import { generateSessionToken } from "../../../services/session-token.js";
import { sessionAuthMiddleware } from "../../../middleware/session-auth.js";
import { originValidationMiddleware } from "../../../middleware/origin-validation.js";
import { LOCAL_CONSENT_HEADER } from "../../../utils/computers/local-consent.js";
import { consumeLocalNonce, resetLocalTerminalNoncesForTests } from "../../../utils/computers/local-terminal-auth.js";

const origin = "http://127.0.0.1:6274";
let sessionToken: string;

function request(path: string, options: {
  headers?: Record<string, string>;
  body?: unknown;
  host?: string;
  base?: string;
  get?: boolean;
} = {}) {
  const app = new Hono();
  app.use("*", originValidationMiddleware, sessionAuthMiddleware);
  app.route("/api/mcp/computers", computers);
  app.route("/api/mcp/agent-sessions", agentSessions);
  return app.request(`${options.base ?? origin}/api/mcp/${path}`, {
    method: options.get ? "GET" : "POST",
    headers: {
      host: options.host ?? "127.0.0.1:6274",
      ...(options.get ? {} : { origin }),
      "content-type": "application/json",
      "X-MCP-Session-Auth": `Bearer ${sessionToken}`,
      ...options.headers,
    },
    body: options.get ? undefined : JSON.stringify(options.body ?? {}),
  });
}

async function grant() {
  const response = await request("computers/local-consent/grant");
  expect(response.status).toBe(200);
  const body = await response.json() as { token: string };
  return body.token;
}

beforeEach(() => {
  config.hosted = false;
  config.agents = true;
  config.computer = true;
  sessionToken = generateSessionToken();
  resetLocalTerminalNoncesForTests();
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("local Playground authentication without a cloud account", () => {
  it("detects installed clients without computer consent or a cloud account", async () => {
    const response = await request("agent-sessions/agents");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.agents).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "codex", installed: expect.any(Boolean), installHint: expect.any(String) }),
    ]));
  });

  it("does not expose detection when local sessions are disabled", async () => {
    config.agents = false;
    const response = await request("agent-sessions/agents");
    expect(response.status).toBe(401);
  });

  it("requires browser authentication to detect clients", async () => {
    const response = await request("agent-sessions/agents", { headers: { "X-MCP-Session-Auth": "Bearer invalid" } });
    expect(response.status).toBe(401);
  });

  it("grants device access and mints a single-use, project-bound nonce without a bearer", async () => {
    const token = await grant();
    const verify = await request("computers/local-consent/verify", { body: { token } });
    expect(await verify.json()).toEqual({ valid: true });
    const response = await request("agent-sessions/token", {
      headers: { [LOCAL_CONSENT_HEADER]: token },
      body: { projectId: "local-project" },
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { nonce: string };
    expect(consumeLocalNonce("agent-sessions", body.nonce)).toMatchObject({ projectId: "local-project" });
    expect(consumeLocalNonce("agent-sessions", body.nonce)).toBeNull();
  });

  it("accepts a local browser even when it carries a guest bearer", async () => {
    const response = await request("computers/local-consent/grant", {
      headers: { authorization: "Bearer guest-session" },
    });
    expect(response.status).toBe(200);
  });

  it.each(["", "Bearer forged-session-token"])("rejects invalid local credentials: %s", async (header) => {
    for (const path of ["computers/local-consent/grant", "agent-sessions/token"]) {
      expect((await request(path, { headers: { "X-MCP-Session-Auth": header } })).status).toBe(401);
    }
  });

  it.each(["", "null", "http://evil.example", "http://127.0.0.1:9999"])("does not waive sign-in for Origin %s", async (value) => {
    expect((await request("computers/local-consent/grant", { headers: { origin: value } })).status).not.toBe(200);
  });

  it("does not treat forwarding headers as local browser proof", async () => {
    expect((await request("computers/local-consent/grant", {
      host: "inspector.example",
      headers: { "x-forwarded-host": "127.0.0.1:6274" },
    })).status).not.toBe(200);
  });

  it("keeps consent required and rejects revoked consent", async () => {
    const token = await grant();
    expect((await request("agent-sessions/token", { body: { projectId: "p" } })).status).toBe(403);
    expect((await request("computers/local-consent/revoke", { body: { token } })).status).toBe(200);
    expect((await request("agent-sessions/token", {
      body: { projectId: "p" }, headers: { [LOCAL_CONSENT_HEADER]: token },
    })).status).toBe(403);
  });

  it("honors the local computer kill switch", async () => {
    config.computer = false;
    expect((await request("computers/local-consent/grant")).status).toBe(404);
    expect((await request("agent-sessions/token")).status).toBe(404);
  });

  it.each(["agents", "hosted"] as const)("keeps the member gates when %s disables local browser access", async (key) => {
    config[key] = key === "hosted";
    expect((await request("computers/local-consent/grant")).status).not.toBe(200);
    expect((await request("agent-sessions/token")).status).not.toBe(200);
  });

  it("does not open the local terminal mint to accountless agent sessions", async () => {
    const token = await grant();
    expect((await request("computers/local-terminal-token", {
      body: { projectId: "p" }, headers: { [LOCAL_CONSENT_HEADER]: token },
    })).status).not.toBe(200);
  });
});

describe("private demo agent access", () => {
  const host = "app-test.trycloudflare.com";
  const base = "https://" + host;
  const headers = { origin: base, "x-forwarded-proto": "https" };
  const remote = { base, host, headers };
  it("limits private Browser access to device setup and same-origin status", async () => {
    const browser = "computers/local-browser/";
    const status = { base, host, get: true, headers: {
      "sec-fetch-site": "same-origin", "x-forwarded-proto": "https",
    } };
    vi.stubEnv("MCPJAM_LOCAL_DEMO", "true");
    vi.stubEnv("MCPJAM_PUBLIC_ORIGIN", base);
    vi.stubEnv("ALLOWED_ORIGINS", base);
    vi.stubEnv("MCPJAM_DEMO_AGENTS", "false");
    try {
      expect((await request(browser + "consent/grant", remote)).status).not.toBe(200);
      vi.stubEnv("MCPJAM_DEMO_AGENTS", "true");
      expect((await request(browser + "status", status)).status).toBe(200);
      expect((await request(browser + "status", { ...status, headers: {
        ...status.headers, "sec-fetch-site": "cross-site",
      } })).status).not.toBe(200);
      expect((await request(browser + "consent/grant")).status).not.toBe(200);
      expect((await request(browser + "profile/export", remote)).status).toBe(401);
      const grant = await request(browser + "consent/grant", remote);
      expect(grant.status).toBe(200);
      const { token } = await grant.json();
      const enabled = await request(browser + "enable-clients", {
        ...remote, headers: { ...headers, "x-mcpjam-browser-consent": token },
      });
      expect(await enabled.json()).toMatchObject({ scope: "device" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("only admits the opted-in HTTPS host with session and consent", async () => {
    vi.stubEnv("MCPJAM_LOCAL_DEMO", "true");
    vi.stubEnv("MCPJAM_PUBLIC_ORIGIN", base);
    vi.stubEnv("ALLOWED_ORIGINS", base);
    vi.stubEnv("MCPJAM_DEMO_AGENTS", "false");
    try {
      const agents = "agent-sessions/agents";
      expect((await request(agents, remote)).status).not.toBe(200);
      vi.stubEnv("MCPJAM_DEMO_AGENTS", "true");
      expect((await request(agents, remote)).status).toBe(200);
      for (const options of [
        { host: "localhost" },
        { base: origin },
        { headers: { ...headers, "x-forwarded-proto": "http" } },
        { headers: { ...headers, "x-forwarded-host": "localhost" } },
        { headers: { ...headers, "X-MCP-Session-Auth": "Bearer invalid" } },
        { headers: { ...headers, origin } },
      ]) {
        expect((await request(agents, { ...remote, ...options })).status).not.toBe(200);
      }
      expect((await request("agent-sessions/token", remote)).status).toBe(403);
      expect((await request("computers/local-terminal-token", remote)).status).not.toBe(200);
      config.hosted = true;
      expect((await request(agents, remote)).status).not.toBe(200);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
