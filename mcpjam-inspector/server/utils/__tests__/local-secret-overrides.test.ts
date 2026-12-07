import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  localSecretHeadersFor,
  normalizeServerUrl,
  withLocalSecretHeaders,
} from "../local-secret-overrides.js";

describe("local secret overrides", () => {
  let dir: string;
  let secretsPath: string;
  let warnings: string[];

  const env = (extra: Record<string, string> = {}) => ({
    MCPJAM_LOCAL_SECRETS: "1",
    MCPJAM_LOCAL_SECRETS_FILE: secretsPath,
    ...extra,
  });
  const options = (extra: Record<string, unknown> = {}) => ({
    hostedMode: false,
    env: env(),
    warn: (message: string) => warnings.push(message),
    ...extra,
  });
  const writeSecrets = (value: unknown) =>
    writeFileSync(secretsPath, JSON.stringify(value));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "local-secrets-"));
    secretsPath = join(dir, "local-secrets.json");
    warnings = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("does nothing unless the flag is set", () => {
    writeSecrets({
      servers: [{ url: "https://a.example/mcp", headers: { X: "1" } }],
    });
    expect(
      localSecretHeadersFor("https://a.example/mcp", {
        ...options(),
        env: { MCPJAM_LOCAL_SECRETS_FILE: secretsPath },
      }),
    ).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("never applies in hosted mode", () => {
    writeSecrets({
      servers: [{ url: "https://a.example/mcp", headers: { X: "1" } }],
    });
    expect(
      localSecretHeadersFor(
        "https://a.example/mcp",
        options({ hostedMode: true }),
      ),
    ).toBeUndefined();
  });

  it("returns static headers for a matching URL", () => {
    writeSecrets({
      servers: [
        {
          url: "https://MCP.example.com/mcp/",
          headers: { Authorization: "Bearer key" },
        },
      ],
    });
    expect(
      localSecretHeadersFor("https://mcp.example.com/mcp", options()),
    ).toEqual({ Authorization: "Bearer key" });
    expect(
      localSecretHeadersFor("https://mcp.example.com/other", options()),
    ).toBeUndefined();
  });

  it("keeps the query when matching", () => {
    expect(normalizeServerUrl("https://x.example/mcp?readonly=true")).toBe(
      "https://x.example/mcp?readonly=true",
    );
    expect(normalizeServerUrl("https://x.example/")).toBe("https://x.example");
    expect(normalizeServerUrl("not a url")).toBeNull();
  });

  it("sends a token file's access token, replacing a static Authorization", () => {
    mkdirSync(join(dir, "tokens"));
    writeFileSync(
      join(dir, "tokens", "notion.json"),
      JSON.stringify({ access_token: "tok", expires_at: 2_000 }),
    );
    writeSecrets({
      servers: [
        {
          url: "https://mcp.notion.com/mcp",
          headers: { authorization: "Bearer old", "X-Extra": "y" },
          tokenFile: "tokens/notion.json",
        },
      ],
    });
    expect(
      localSecretHeadersFor(
        "https://mcp.notion.com/mcp",
        options({ now: 1_000 }),
      ),
    ).toEqual({ Authorization: "Bearer tok", "X-Extra": "y" });
    expect(warnings).toEqual([]);
  });

  it("warns, but still sends, an expired token", () => {
    writeFileSync(
      join(dir, "t.json"),
      JSON.stringify({ access_token: "tok", expires_at: 500 }),
    );
    writeSecrets({
      servers: [{ url: "https://a.example/mcp", tokenFile: "t.json" }],
    });
    expect(
      localSecretHeadersFor("https://a.example/mcp", options({ now: 1_000 })),
    ).toEqual({ Authorization: "Bearer tok" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/expired/);
  });

  it("warns instead of throwing on a missing or broken file", () => {
    expect(
      localSecretHeadersFor("https://a.example/mcp", options()),
    ).toBeUndefined();
    writeFileSync(secretsPath, "{ not json");
    expect(
      localSecretHeadersFor("https://a.example/mcp", options()),
    ).toBeUndefined();
    writeSecrets({ servers: [{ url: "https://a.example/mcp", tokenFile: "missing.json" }] });
    expect(
      localSecretHeadersFor("https://a.example/mcp", options()),
    ).toBeUndefined();
    expect(warnings).toHaveLength(3);
  });

  it("never puts header values in warnings", () => {
    writeSecrets({
      servers: [{ url: "https://a.example/mcp", headers: { Authorization: 42 } }],
    });
    expect(
      localSecretHeadersFor("https://a.example/mcp", options()),
    ).toBeUndefined();
    expect(warnings.join(" ")).not.toMatch(/42/);
  });

  it("merges over stored headers, replacing Authorization case-insensitively", () => {
    writeSecrets({
      servers: [
        { url: "https://a.example/mcp", headers: { Authorization: "Bearer local" } },
      ],
    });
    const infos: string[] = [];
    const base = { authorization: "Bearer stored", "X-Keep": "1" };
    expect(
      withLocalSecretHeaders("https://a.example/mcp", base, {
        ...options(),
        info: (message: string) => infos.push(message),
      }),
    ).toEqual({ "X-Keep": "1", Authorization: "Bearer local" });
    expect(infos).toEqual(["Applying local secret headers"]);
    expect(base).toEqual({ authorization: "Bearer stored", "X-Keep": "1" });
  });

  it("returns the same headers object when nothing applies", () => {
    const base = { "X-Keep": "1" };
    expect(
      withLocalSecretHeaders("https://a.example/mcp", base, {
        ...options(),
        env: {},
      }),
    ).toBe(base);
  });
});
