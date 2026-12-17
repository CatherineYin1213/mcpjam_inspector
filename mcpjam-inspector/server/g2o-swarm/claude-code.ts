/**
 * Claude Code harness for the G2O swarm. The agent is the developer's local
 * `claude` CLI, which reaches the benchmark server only through G2O's tool
 * relay (the same one the Codex harness uses), so every write is recorded.
 * Built-in tools are off; each swarm session is one CLI session, and the
 * simulated user's follow-ups resume it.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODEX_APPSERVER_HOST_TOOLS_MCP_SOURCE } from "../utils/harness/codex-appserver/bootstrap/generated/codex-appserver-bridge.bundled.js";
import { startHostToolRelay } from "../utils/harness/codex-appserver/bridge/host-tool-relay.js";
import { RELAY_MCP_SERVER_NAME } from "../utils/harness/codex-appserver/shared/tool-names.js";
import { runClaude } from "./claude-cli.js";
import type { CodexSession } from "./codex.js";
import { codexTools, type CodexTools } from "./codex-tools.js";

export async function openClaudeCodeSession(
  args: CodexTools & {
    model: string;
    systemPrompt: string;
    signal: AbortSignal;
  },
): Promise<CodexSession> {
  const tools = await codexTools(args);
  const cwd = await mkdtemp(join(tmpdir(), "g2o-claude-code-"));
  let relay: Awaited<ReturnType<typeof startHostToolRelay>> | undefined;
  const close = async () => {
    try {
      await Promise.all([relay?.close(), tools.end()]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  try {
    const entry = join(cwd, "host-tools.mjs");
    await writeFile(entry, CODEX_APPSERVER_HOST_TOOLS_MCP_SOURCE, { mode: 0o600 });
    relay = await startHostToolRelay(tools);
    const mcpConfig = join(cwd, "mcp.json");
    await writeFile(
      mcpConfig,
      JSON.stringify({
        mcpServers: {
          [RELAY_MCP_SERVER_NAME]: {
            command: process.execPath,
            args: [entry],
            env: {
              MCPJAM_HOST_TOOL_RELAY_URL: relay.url,
              MCPJAM_HOST_TOOL_RELAY_CREDENTIAL: relay.credential,
            },
          },
        },
      }),
      { mode: 0o600 },
    );
    const flags = [
      "--model",
      args.model,
      "--tools",
      "",
      "--mcp-config",
      mcpConfig,
      "--strict-mcp-config",
      "--allowedTools",
      `mcp__${RELAY_MCP_SERVER_NAME}__*`,
      "--permission-mode",
      "dontAsk",
      "--append-system-prompt",
      `${args.systemPrompt} Use only the benchmark MCP tools for this task.`,
      "--max-turns",
      String(args.maxSteps + 2),
    ];
    let sessionId: string | undefined;
    return {
      async turn(message, history) {
        const deadline = AbortSignal.any([args.signal, AbortSignal.timeout(300_000)]);
        tools.begin(deadline, history);
        try {
          const result = await runClaude({
            flags: sessionId ? [...flags, "--resume", sessionId] : flags,
            input: message,
            cwd,
            signal: deadline,
          });
          sessionId = result.sessionId ?? sessionId;
          return { text: result.text, usage: result.usage };
        } finally {
          await tools.end();
        }
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
