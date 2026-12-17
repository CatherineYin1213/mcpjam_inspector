import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMcpServer } from "../../../../shared/agent-session-protocol.js";
import type { AgentConnection } from "../agent-connection.js";
import { localSecretMcpServers } from "../local-secret-mcp-servers.js";
import { AgentSessionManager } from "../session-manager.js";
import { AgentSessionStore } from "../store.js";

const URL_A = "https://mcp.example.com/mcp";
const http = (url: string): AgentMcpServer => ({
  type: "http",
  name: "a",
  url,
  headers: [],
});

describe("local secrets for agent MCP servers", () => {
  let dir: string;
  let secretsPath: string;
  const options = (extra: Record<string, unknown> = {}) => ({
    hostedMode: false,
    env: { MCPJAM_LOCAL_SECRETS: "1", MCPJAM_LOCAL_SECRETS_FILE: secretsPath },
    warn: () => {},
    ...extra,
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "agent-local-secrets-"));
    secretsPath = join(dir, "local-secrets.json");
    writeFileSync(
      secretsPath,
      JSON.stringify({
        servers: [{ url: URL_A, headers: { Authorization: "Bearer local" } }],
      }),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("adds the local header to a matching http server", () => {
    const out = localSecretMcpServers(options())([http(URL_A)]);
    expect(out[0]).toMatchObject({
      headers: [{ name: "Authorization", value: "Bearer local" }],
    });
  });

  it("replaces a browser header of the same name, whatever its case", () => {
    const server = {
      ...http(URL_A),
      headers: [
        { name: "authorization", value: "Bearer stale" },
        { name: "X-Keep", value: "1" },
      ],
    } as AgentMcpServer;
    const out = localSecretMcpServers(options())([server]);
    expect((out[0] as { headers: unknown }).headers).toEqual([
      { name: "X-Keep", value: "1" },
      { name: "Authorization", value: "Bearer local" },
    ]);
  });

  it("leaves other servers, stdio servers and the input untouched", () => {
    const other = http("https://other.example.com/mcp");
    const stdio: AgentMcpServer = {
      type: "stdio",
      name: "s",
      command: "x",
      args: [],
      env: [],
    };
    const input = [other, stdio, http(URL_A)];
    const out = localSecretMcpServers(options())(input);
    expect(out[0]).toBe(other);
    expect(out[1]).toBe(stdio);
    expect((input[2] as { headers: unknown[] }).headers).toEqual([]);
  });

  it("does nothing when the flag is off or in hosted mode", () => {
    const input = [http(URL_A)];
    expect(localSecretMcpServers(options({ env: {} }))(input)).toBe(input);
    expect(localSecretMcpServers(options({ hostedMode: true }))(input)).toBe(
      input,
    );
  });

  it("reaches the agent on start but not the stored session", async () => {
    const started: AgentMcpServer[][] = [];
    const store = await AgentSessionStore.open(join(dir, "s.sqlite"));
    const manager = new AgentSessionManager({
      store,
      workspaceRoot: dir,
      mcpServerTransform: localSecretMcpServers(options()),
      connect: (request) =>
        ({
          start: async (args: { mcpServers: AgentMcpServer[] }) => {
            started.push(args.mcpServers);
            request.onSessionOpened?.("native");
          },
          close: async () => {},
        }) as unknown as AgentConnection,
    });
    const { started: done, session } = manager.createSession({
      projectId: "p",
      cli: "claude-code",
      cwd: dir,
      mcpServers: [
        http(URL_A),
        {
          type: "stdio",
          name: "notes",
          command: "example-command",
          args: ["example-argument"],
          env: [{ name: "NOTES_PATH", value: "example-path" }],
        },
      ],
    });
    await done;
    expect(started[0][0]).toMatchObject({
      headers: [{ name: "Authorization", value: "Bearer local" }],
    });
    const events = store.readEventsAfter(session.id, 0);
    expect(events[0]).toMatchObject({
      type: "state_changed",
      state: "starting",
      attachedMcpServers: [
        { name: "a", type: "http" },
        { name: "notes", type: "stdio" },
      ],
    });
    const stored = JSON.stringify(events);
    expect(stored).not.toContain("Bearer local");
    expect(stored).not.toContain(URL_A);
    expect(stored).not.toContain("headers");
    expect(stored).not.toContain("example-");
    store.close();
  });
});
