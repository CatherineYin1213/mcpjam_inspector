import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let app: any;
let token: string;
let resources: string;
beforeAll(async () => {
  vi.resetModules();
  resources = mkdtempSync(join(tmpdir(), "inspector-document-"));
  mkdirSync(join(resources, "client"));
  writeFileSync(
    join(resources, "client", "index.html"),
    "<!doctype html><html><head><title>Inspector</title></head><body>test document</body></html>",
  );
  vi.stubEnv("VITE_MCPJAM_HOSTED_MODE", "false");
  vi.stubEnv("MCPJAM_ALLOWED_HOSTS", "192.168.1.50,*.tunnels.mcpjam.com");
  vi.stubEnv("ELECTRON_APP", "true");
  vi.stubEnv("IS_PACKAGED", "true");
  vi.stubEnv("ELECTRON_RESOURCES_PATH", resources);
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("CONVEX_HTTP_URL", "https://test.convex.site");
  const { createHonoApp } = await import("../app.js");
  app = (await createHonoApp()).app;
  token = (await import("../services/session-token.js")).getSessionToken()!;
  expect(token.length).toBeGreaterThan(23);
}, 120_000);
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(resources, { recursive: true, force: true });
});

describe("session credentials reach only a browser on this machine", () => {
  const cases = [
    { Host: "localhost:6274" },
    { Host: "localhost:6274", "X-Forwarded-Host": "a.tunnels.mcpjam.com" },
    { Host: "localhost:6274", "X-Forwarded-For": "198.51.100.1" },
    { Host: "192.168.1.50:6274" },
    { Host: "a.tunnels.mcpjam.com" },
  ];
  it.each(cases)("refuses credential acquisition with %j", async (headers) => {
    const response = await app.request("/api/session-token", { headers });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      code: "ACCESS_LINK_REQUIRED",
    });
  });
  const peer = (remoteAddress: string) => ({
    incoming: { socket: { remoteAddress } },
  });
  it("hands the token to a loopback browser naming a loopback host", async () => {
    const response = await app.request(
      "/api/session-token",
      { headers: { Host: "localhost:6274", Origin: "http://localhost:5173" } },
      peer("127.0.0.1"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, token });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it.each([
    ["a remote peer", "192.168.1.20", { Host: "localhost:6274" }],
    [
      "a tunnel",
      "127.0.0.1",
      { Host: "localhost:6274", "X-Forwarded-Host": "a.tunnels.mcpjam.com" },
    ],
    [
      "a proxied remote client",
      "127.0.0.1",
      { Host: "localhost:6274", "X-Forwarded-For": "127.0.0.1, 198.51.100.1" },
    ],
    ["a rebinding host", "127.0.0.1", { Host: "192.168.1.50:6274" }],
    [
      "a foreign origin",
      "::ffff:127.0.0.1",
      { Host: "localhost:6274", Origin: "http://192.168.1.50:6274" },
    ],
  ])("withholds the token from %s", async (_label, address, headers) => {
    const response = await app.request(
      "/api/session-token",
      { headers },
      peer(address),
    );
    expect(response.status).not.toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain(token);
  });
  it("denies unconfigured hosts", async () => {
    expect(
      (
        await app.request("/api/session-token", {
          headers: { Host: "evil.example" },
        })
      ).status,
    ).toBe(403);
  });
  it("answers no other route for an unconfigured host either", async () => {
    for (const path of ["/", "/health", "/api/mcp/servers"]) {
      const response = await app.request(path, {
        headers: {
          Host: "evil.example:6274",
          "X-MCP-Session-Auth": `Bearer ${token}`,
        },
      });
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe("HOST_NOT_ALLOWED");
    }
  });
  it("only confirms a credential already held by the caller", async () => {
    const response = await app.request("/api/session-token", {
      headers: {
        Host: "localhost:6274",
        "X-MCP-Session-Auth": `Bearer ${token}`,
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it.each(["/", "/testest"])(
    "serves real production HTML without a credential at %s",
    async (path) => {
      for (const headers of cases) {
        const response = await app.request(path, { headers });
        expect(response.status).toBe(200);
        const html = await response.text();
        expect(html).toContain("test document");
        expect(html).not.toContain(token);
        expect(html).not.toContain("__MCP_SESSION_TOKEN__");
      }
    },
  );
});
