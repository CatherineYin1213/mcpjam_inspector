/**
 * Local Antigravity (`agy acp`) harness for G2O swarm sessions.
 *
 * Exposes the selected suite's wrapped tools (`codexTools`) over a per-session
 * loopback Streamable HTTP MCP server protected with a random Bearer token,
 * drives the user's local `agy acp` process over ACP with the chosen Gemini
 * model, and records every tool call and write for end-state verification.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { Server } from "@modelcontextprotocol/server";
import type { ModelMessage } from "ai";
import type {
  AgentApprovalOutcome,
  AgentConfigOption,
  AgentPermissionOption,
  AgentTraceEventBody,
} from "../../shared/agent-session-trace.js";
import { probeLocalHostModels } from "../local-evals/local-host-driver.js";
import {
  createProcessAgentConnectionFactory,
  type AgentConnection,
  type AgentConnectionFactory,
} from "../utils/agent-sessions/agent-connection.js";
import {
  agentCliDefinition,
  buildAgentCliEnv,
} from "../utils/agent-sessions/agent-registry.js";
import { AgentCliSupervisor } from "../utils/agent-sessions/cli-supervisor.js";
import { logger } from "../utils/logger.js";
import type { AgentTurn } from "./agent.js";
import {
  ANTIGRAVITY_AUX_DEFAULT_MODEL,
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_THOUGHT_LEVELS,
  ANTIGRAVITY_TURN_TIMEOUT_MS,
  antigravityTracePreviewLimit,
  resolveAntigravityCli,
  runAntigravityPrompt,
  type AntigravityThoughtLevel,
} from "./antigravity-local.js";
import { codexTools, type CodexTools } from "./codex-tools.js";

export {
  ANTIGRAVITY_AUX_DEFAULT_MODEL,
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_THOUGHT_LEVELS,
  resolveAntigravityCli,
  runAntigravityPrompt,
  type AntigravityThoughtLevel,
};

const BENCH_MCP_SERVER_NAME = "g2o_bench";
const MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024;
// A cold `agy` start under a full batch can take minutes; a setup timeout here wastes the trial.
const PREFLIGHT_TIMEOUT_MS = 120_000;
const STARTUP_TIMEOUT_MS = 180_000;

export type AntigravitySession = {
  turn(message: string, history: ModelMessage[]): Promise<Pick<AgentTurn, "text" | "usage">>;
  close(): Promise<void>;
};

export type AntigravityModelOption = {
  value: string;
  name: string;
  description?: string;
};

export type AntigravityModelsInfo = {
  installed: boolean;
  installHint: string;
  currentValue: string | null;
  options: AntigravityModelOption[];
};

type WrappedTools = Awaited<ReturnType<typeof codexTools>>;

function bearerMatches(header: string | undefined, expectedToken: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const actual = Buffer.from(header.slice("Bearer ".length), "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_HTTP_BODY_BYTES) {
        req.destroy(new Error("MCP request body exceeded size limit."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function formatMcpToolResult(output: unknown): {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
} {
  if (
    output &&
    typeof output === "object" &&
    "content" in output &&
    Array.isArray((output as { content: unknown }).content)
  ) {
    const record = output as {
      content: Array<{ type?: string; text?: string }>;
      isError?: boolean;
    };
    const texts = record.content
      .map((item) => (typeof item?.text === "string" ? item.text : JSON.stringify(item)))
      .filter(Boolean);
    return {
      content: [{ type: "text", text: texts.join("\n") || JSON.stringify(output) }],
      ...(record.isError ? { isError: true } : {}),
    };
  }
  const text = typeof output === "string" ? output : JSON.stringify(output ?? null);
  return { content: [{ type: "text", text }] };
}

/**
 * Per-session stateless Streamable HTTP MCP bridge exposing only the suite's
 * wrapped tools on `127.0.0.1` with Bearer auth.
 */
export async function startG2OMcpBridge(tools: WrappedTools): Promise<{
  url: string;
  token: string;
  close: () => Promise<void>;
}> {
  const token = randomBytes(24).toString("hex");
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      if (req.url !== "/mcp") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }
      if (!bearerMatches(req.headers.authorization, token)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      let parsedBody: unknown;
      try {
        parsedBody = await readJsonBody(req);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid JSON body" }));
        return;
      }

      const mcpServer = new Server(
        { name: BENCH_MCP_SERVER_NAME, version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      mcpServer.setRequestHandler("tools/list", async () => ({
        tools: tools.listTools().map((descriptor) => ({
          name: descriptor.name,
          ...(descriptor.title ? { title: descriptor.title } : {}),
          ...(descriptor.description ? { description: descriptor.description } : {}),
          inputSchema: {
            ...(descriptor.inputSchema as Record<string, never>),
            type: "object" as const,
          },
        })),
      }));
      mcpServer.setRequestHandler("tools/call", async (request) => {
        const params = request.params as { name: string; arguments?: Record<string, unknown> };
        try {
          const result = await tools.callTool({
            toolName: params.name,
            input: params.arguments ?? {},
          });
          return formatMcpToolResult(result);
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          return {
            isError: true,
            content: [{ type: "text", text }],
          };
        }
      });

      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on("close", () => {
        void transport.close().catch((error: unknown) => {
          logger.debug("[g2o-swarm] Antigravity MCP transport close failed", {
            error: String(error),
          });
        });
        void mcpServer.close().catch((error: unknown) => {
          logger.debug("[g2o-swarm] Antigravity MCP server close failed", {
            error: String(error),
          });
        });
      });

      try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
      } catch (error) {
        logger.warn("[g2o-swarm] Antigravity MCP bridge request failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "MCP bridge request failed" }));
        }
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function pickPermissionOutcome(
  options: readonly AgentPermissionOption[],
  allow: boolean,
): AgentApprovalOutcome {
  const preferred = allow
    ? (["allow_always", "allow_once"] as const)
    : (["reject_once", "reject_always"] as const);
  for (const kind of preferred) {
    const match = options.find((option) => option.kind === kind);
    if (match) return { outcome: "selected", optionId: match.optionId };
  }
  return { outcome: "cancelled" };
}

export type TrackedToolCallMeta = {
  toolName?: string;
  title?: string;
  rawInput?: unknown;
};

function isBenchmarkRawInput(rawInput: unknown): boolean {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    return false;
  }
  const record = rawInput as Record<string, unknown>;
  return (
    record.ServerName === BENCH_MCP_SERVER_NAME ||
    record.server === BENCH_MCP_SERVER_NAME
  );
}

/**
 * Only auto-approve calls to our per-session `g2o_bench` MCP server (and reads
 * of its generated schema cache); reject shell commands or external file edits.
 */
export function isBenchmarkPermissionAllowed(
  event: Extract<AgentTraceEventBody, { type: "permission_request" }>,
  trackedCall?: TrackedToolCallMeta,
): boolean {
  if (isBenchmarkRawInput(trackedCall?.rawInput)) {
    return true;
  }
  const haystacks = [trackedCall?.toolName, trackedCall?.title, event.title].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  for (const text of haystacks) {
    if (
      text.includes(BENCH_MCP_SERVER_NAME) ||
      text.includes(`mcp__${BENCH_MCP_SERVER_NAME}__`)
    ) {
      return true;
    }
  }
  return false;
}

function createAntigravityConnect(
  supervisor: AgentCliSupervisor,
  env: NodeJS.ProcessEnv = process.env,
): AgentConnectionFactory {
  return createProcessAgentConnectionFactory({
    launch: (request) => supervisor.launch(request),
    resolveCli: () => resolveAntigravityCli(env),
    env: () => buildAgentCliEnv(env),
  });
}

async function raceAbort<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Lists models reported by the local Antigravity CLI (`agy acp`). */
export async function listAntigravityModels(
  options?: { connect?: AgentConnectionFactory; env?: NodeJS.ProcessEnv },
): Promise<AntigravityModelsInfo> {
  const definition = agentCliDefinition("antigravity");
  const env = options?.env ?? process.env;
  const resolved = options?.connect ? { definition, executable: "agy" } : resolveAntigravityCli(env);
  if (!resolved) {
    return {
      installed: false,
      installHint: definition.installHint,
      currentValue: null,
      options: [],
    };
  }
  const hasOverride = Boolean(env.G2O_AGY_BIN?.trim());
  if (options?.connect) {
    const probed = await probeLocalHostModels("antigravity", {
      connect: options.connect,
      bypassCache: true,
    });
    return {
      installed: true,
      installHint: definition.installHint,
      currentValue: probed.currentValue,
      options: probed.options,
    };
  }
  if (hasOverride) {
    const supervisor = new AgentCliSupervisor();
    try {
      const probed = await probeLocalHostModels("antigravity", {
        connect: createAntigravityConnect(supervisor, env),
        bypassCache: true,
      });
      return {
        installed: true,
        installHint: definition.installHint,
        currentValue: probed.currentValue,
        options: probed.options,
      };
    } finally {
      await supervisor.stopAll();
    }
  }
  const probed = await probeLocalHostModels("antigravity");
  return {
    installed: true,
    installHint: definition.installHint,
    currentValue: probed.currentValue,
    options: probed.options,
  };
}

/** Fail before preparing a shared workspace if `agy` is missing or cannot run the model. */
export async function checkAntigravity(
  model: string,
  signal: AbortSignal,
  deps?: { listModels?: () => Promise<AntigravityModelsInfo> },
): Promise<void> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(PREFLIGHT_TIMEOUT_MS)]);
  const info = await raceAbort(deadline, () =>
    deps?.listModels ? deps.listModels() : listAntigravityModels(),
  );
  if (!info.installed) {
    throw new Error(
      `Antigravity CLI (agy) is not installed. ${info.installHint}`,
    );
  }
  if (info.options.length === 0) {
    throw new Error(
      "Could not list models from the local Antigravity CLI (agy acp). Verify agy is working and sign in with `agy login`.",
    );
  }
  if (!info.options.some((option) => option.value === model)) {
    throw new Error(
      `The local Antigravity CLI does not list ${model}. Choose an available Antigravity model.`,
    );
  }
}

/** Each persona gets its own ephemeral Antigravity ACP session. Follow-ups reuse it. */
export async function openAntigravitySession(
  args: CodexTools & {
    model: string;
    systemPrompt: string;
    thoughtLevel?: AntigravityThoughtLevel;
    signal: AbortSignal;
    connect?: AgentConnectionFactory;
  },
): Promise<AntigravitySession> {
  const tools = await codexTools({
    tools: args.tools,
    writtenKeys: args.writtenKeys,
    calls: args.calls,
    maxSteps: args.maxSteps,
    previewLimit: antigravityTracePreviewLimit(args.model),
  });
  const cwd = await mkdtemp(join(tmpdir(), "g2o-antigravity-"));
  const supervisor = args.connect ? null : new AgentCliSupervisor();
  let bridge: Awaited<ReturnType<typeof startG2OMcpBridge>> | undefined;
  let conn: AgentConnection | undefined;
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await Promise.allSettled([
        conn?.close(),
        supervisor?.stopAll(),
        bridge?.close(),
        tools.end(),
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  let exitedError: Error | null = null;
  let onExitReject: ((error: Error) => void) | undefined;
  let configOptions: readonly AgentConfigOption[] = [];
  const toolCallsByCallId = new Map<string, TrackedToolCallMeta>();
  let activeTurnText = "";
  let activeTurnUsage = { inputTokens: 0, outputTokens: 0 };
  let activeTurnError: string | null = null;

  try {
    bridge = await startG2OMcpBridge(tools);
    const connect = args.connect ?? createAntigravityConnect(supervisor!);
    const runtime = connect({
      sessionId: `g2o-agy-${randomUUID().slice(0, 8)}`,
      cli: "antigravity",
      cwd,
      onEvent(event) {
        if (event.type === "session_config") {
          configOptions = event.options;
          return;
        }
        if (event.type === "tool_call" || event.type === "tool_call_update") {
          const prev = toolCallsByCallId.get(event.toolCallId);
          toolCallsByCallId.set(event.toolCallId, {
            toolName: event.toolName ?? prev?.toolName,
            title: event.title ?? prev?.title,
            rawInput: event.rawInput ?? prev?.rawInput,
          });
          return;
        }
        if (event.type === "permission_request") {
          const allow = isBenchmarkPermissionAllowed(
            event,
            toolCallsByCallId.get(event.toolCallId),
          );
          runtime.respondToPermission(
            event.requestId,
            pickPermissionOutcome(event.options, allow),
          );
          return;
        }
        if (event.type === "agent_message_chunk") {
          activeTurnText += event.text;
          return;
        }
        if (event.type === "turn_usage") {
          activeTurnUsage.inputTokens += event.inputTokens ?? 0;
          activeTurnUsage.outputTokens += event.outputTokens ?? 0;
          return;
        }
        if (event.type === "error") {
          activeTurnError = event.message;
        }
      },
      onExit(info) {
        exitedError = new Error(
          `Antigravity exited unexpectedly: ${info.message}. Check the local agy CLI and sign in again.`,
        );
        onExitReject?.(exitedError);
      },
    });
    conn = runtime;

    const startupSignal = AbortSignal.any([args.signal, AbortSignal.timeout(STARTUP_TIMEOUT_MS)]);
    await raceAbort(startupSignal, async () => {
      await runtime.start({
        mcpServers: [
          {
            type: "http",
            name: BENCH_MCP_SERVER_NAME,
            url: bridge!.url,
            headers: [{ name: "Authorization", value: `Bearer ${bridge!.token}` }],
          },
        ],
      });
      await runtime.setConfigOption("model", args.model);
      if (args.thoughtLevel) {
        const thoughtOption = configOptions.find((option) => option.id === "thought_level");
        if (thoughtOption?.type === "select") {
          // Running another level than the one recorded on the run would change the experiment.
          if (!thoughtOption.options.some((option) => option.value === args.thoughtLevel)) {
            throw new Error(
              `Antigravity offers ${thoughtOption.options.map((option) => option.value).join(", ")} ` +
                `thought levels for ${args.model}, not ${args.thoughtLevel}. On the Gemini gateway, pin ` +
                "the level with G2O_GEMINI_REASONING_EFFORT and leave thoughtLevel unset.",
            );
          }
          await runtime.setConfigOption("thought_level", args.thoughtLevel);
        }
      }
    });

    let turnIndex = 0;
    return {
      async turn(message, history) {
        if (exitedError) throw exitedError;
        const deadline = AbortSignal.any([
          args.signal,
          AbortSignal.timeout(ANTIGRAVITY_TURN_TIMEOUT_MS),
        ]);
        activeTurnText = "";
        activeTurnUsage = { inputTokens: 0, outputTokens: 0 };
        activeTurnError = null;

        const promptText =
          turnIndex === 0
            ? `${args.systemPrompt}\n\nUse only the ${BENCH_MCP_SERVER_NAME} MCP tools for this task. Do not run shell commands or modify local files.\n\n${message}`
            : message;
        turnIndex += 1;

        tools.begin(deadline, history);
        const onAbort = () => {
          void runtime.cancel().catch((error: unknown) => {
            logger.debug("[g2o-swarm] Antigravity cancel failed", { error: String(error) });
          });
        };
        deadline.addEventListener("abort", onAbort, { once: true });

        try {
          const exitPromise = new Promise<never>((_, reject) => {
            onExitReject = reject;
          });
          const stopReason = await raceAbort(deadline, () =>
            Promise.race([runtime.prompt(promptText), exitPromise]),
          );
          if (activeTurnError) {
            throw new Error(activeTurnError);
          }
          if (stopReason === "cancelled" && deadline.aborted) {
            throw deadline.reason instanceof Error
              ? deadline.reason
              : new Error("Antigravity turn was cancelled.");
          }
          return {
            text: activeTurnText.trim(),
            usage: { ...activeTurnUsage },
          };
        } finally {
          onExitReject = undefined;
          deadline.removeEventListener("abort", onAbort);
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
