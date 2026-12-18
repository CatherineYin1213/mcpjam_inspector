/**
 * Local ACP coding-agent driver for `/evaluate` local test suites.
 *
 * Drives any registered ACP CLI (Codex, GitHub Copilot, Claude Code, Cursor,
 * OpenCode, Antigravity) through `AgentSessionManager` + `AgentCliSupervisor`
 * in an isolated per-session workspace under a configurable permission policy
 * (`bypass` | `approve` | `deny`), recording turns, USD cost, permissions,
 * and normalized MCP vs host-internal tool calls.
 */
import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  AgentCliId,
  AgentInitialConfig,
  AgentMcpServer,
} from "../../shared/agent-session-protocol.js";
import {
  isTerminalAgentSessionState,
  type AgentPermissionOption,
  type AgentTraceEvent,
} from "../../shared/agent-session-trace.js";
import {
  createProcessAgentConnectionFactory,
  type AgentConnectionFactory,
} from "../utils/agent-sessions/agent-connection.js";
import {
  buildAgentCliEnv,
  detectAgentClis,
  resolveAgentCli,
} from "../utils/agent-sessions/agent-registry.js";
import { AgentCliSupervisor } from "../utils/agent-sessions/cli-supervisor.js";
import { configForPolicy } from "../utils/agent-sessions/headless-run.js";
import { AgentSessionManager } from "../utils/agent-sessions/session-manager.js";
import { AgentSessionStore } from "../utils/agent-sessions/store.js";
import { logger } from "../utils/logger.js";
import type {
  LocalEvalPermissionPolicy,
  LocalEvalPermissionsSummary,
  LocalEvalToolCall,
} from "./types.js";

const DEFAULT_TURN_TIMEOUT_MS = 180_000;

export function localHostSetupProblem(
  cli: AgentCliId,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const match = detectAgentClis(env).find((entry) => entry.id === cli);
  if (!match) return `Unknown local agent host: ${cli}.`;
  if (!match.installed) {
    return `${match.displayName} is not installed on PATH. Install it with: ${match.installHint}`;
  }
  return null;
}

function normalizeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Normalizes harness-specific MCP tool titles (`mcp__server__tool`,
 * `server: tool`, `server-tool`, `server--tool`) back to the bare MCP tool name.
 */
export function normalizeAcpToolName(
  rawTitle: string,
  rawToolName: string | undefined,
  serverNames: readonly string[],
): string {
  const candidates = [rawToolName, rawTitle].map((s) => s?.trim() ?? "").filter(Boolean);
  for (const candidate of candidates) {
    const mcpMatch = /^mcp__[^_]+(?:_[^_]+)*__(.+)$/i.exec(candidate);
    if (mcpMatch?.[1]) return mcpMatch[1].trim();
    const agyMatch = /^MCP Tool\s+(.+)$/i.exec(candidate);
    if (agyMatch?.[1]) return agyMatch[1].trim();
  }
  const serverSlugs = serverNames.map(normalizeSlug).filter(Boolean);
  for (const candidate of candidates) {
    for (const slug of serverSlugs) {
      const normalized = normalizeSlug(candidate);
      if (normalized.startsWith(`${slug}-`) && candidate.length > slug.length + 1) {
        const afterPrefix = candidate
          .replace(/^[^a-zA-Z0-9]+/, "")
          .slice(slug.length)
          .replace(/^[-_:/.\s]+/, "")
          .trim();
        if (afterPrefix) return afterPrefix;
      }
    }
    const doubleDash = candidate.lastIndexOf("--");
    if (doubleDash >= 0 && doubleDash + 2 < candidate.length) {
      const tail = candidate.slice(doubleDash + 2).trim();
      if (tail) return tail;
    }
  }
  return (rawToolName || rawTitle || "tool").trim();
}

/**
 * Classifies an ACP tool call as an MCP server tool vs a host-internal tool
 * (e.g. Codex Guardian Review, local Bash/Read) using server-name prefixes
 * and standard ACP MCP envelopes.
 */
export function classifyAcpToolSource(
  rawTitle: string,
  rawToolName: string | undefined,
  rawInput: unknown,
  serverNames: readonly string[],
): "mcp" | "host_internal" {
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const rec = rawInput as Record<string, unknown>;
    if (
      (typeof rec.server === "string" && typeof rec.tool === "string" && "arguments" in rec) ||
      (typeof rec.ServerName === "string" && typeof rec.ToolName === "string")
    ) {
      return "mcp";
    }
  }
  const candidates = [rawToolName, rawTitle].map((s) => s?.trim() ?? "").filter(Boolean);
  const serverSlugs = serverNames.map(normalizeSlug).filter(Boolean);
  for (const candidate of candidates) {
    if (/^mcp__[^_]+(?:_[^_]+)*__.+$/i.test(candidate)) return "mcp";
    if (/^MCP Tool\s+.+$/i.test(candidate)) return "mcp";
    const normalized = normalizeSlug(candidate);
    for (const slug of serverSlugs) {
      if (normalized.startsWith(`${slug}-`) && candidate.length > slug.length + 1) {
        return "mcp";
      }
    }
    if (candidate.includes("--")) return "mcp";
  }
  return "host_internal";
}

export function unwrapAcpToolInput(rawInput: unknown): unknown {
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const rec = rawInput as Record<string, unknown>;
    if (typeof rec.server === "string" && typeof rec.tool === "string" && "arguments" in rec) {
      return rec.arguments;
    }
    if (typeof rec.ServerName === "string" && typeof rec.ToolName === "string" && "Arguments" in rec) {
      return rec.Arguments;
    }
  }
  return rawInput;
}

/** A completed ACP call can still carry an MCP error result. */
function isMcpFailure(name: string, result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  if ("isError" in result && result.isError === true) return true;

  // These servers can report limits as a JSON text part without isError.
  if (name !== "tavily_search" && name !== "search_papers") return false;
  if (!("content" in result)) return false;
  const { content } = result;
  if (!Array.isArray(content) || content.length !== 1) return false;
  const [part] = content;
  if (part?.type !== "text" || typeof part.text !== "string") return false;
  try {
    const payload: unknown = JSON.parse(part.text);
    if (!payload || typeof payload !== "object") return false;
    if (name === "search_papers") {
      return (
        "status" in payload &&
        payload.status === "rate_limited" &&
        "http_status" in payload &&
        payload.http_status === 429
      );
    }
    return (
      "code" in payload &&
      payload.code === "monthly_cap_reached_bonus_eligible"
    );
  } catch {
    // A normal tool reply can be plain text.
    return false;
  }
}

export function unwrapAcpToolOutput(rawOutput: unknown): unknown {
  if (rawOutput && typeof rawOutput === "object" && !Array.isArray(rawOutput)) {
    const rec = rawOutput as Record<string, unknown>;
    if ("result" in rec && rec.result !== null && typeof rec.result === "object") {
      return rec.result;
    }
  }
  return rawOutput;
}

function pickPermissionOption(
  options: readonly AgentPermissionOption[],
  decision: "allow" | "deny",
): string | null {
  const kinds =
    decision === "allow"
      ? (["allow_once", "allow_always"] as const)
      : (["reject_once", "reject_always"] as const);
  for (const kind of kinds) {
    const found = options.find((option) => option.kind === kind);
    if (found) return found.optionId;
  }
  return decision === "allow" ? (options[0]?.optionId ?? null) : null;
}

function preview(value: unknown, limit = 400): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "").slice(0, limit);
}

export type LocalHostTurn = {
  text: string;
  toolCalls: LocalEvalToolCall[];
  turns: number;
  model?: string;
  costUsd: number | null;
  permissions: LocalEvalPermissionsSummary;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedReadTokens: number;
    totalTokens?: number;
  };
};

/** A failed turn can still contain completed calls and billable usage. */
export class LocalHostTurnError extends Error {
  constructor(
    cause: Error,
    readonly partial: LocalHostTurn,
  ) {
    super(cause.message, { cause });
  }
}

export interface LocalHostAgentSession {
  sendTurn(prompt: string): Promise<LocalHostTurn>;
  close(): Promise<void>;
}

export async function openLocalHostSession(args: {
  cli: AgentCliId;
  runId: string;
  sessionKey: string;
  mcpServers: readonly AgentMcpServer[];
  systemPrompt: string;
  permissionPolicy?: LocalEvalPermissionPolicy;
  model?: string;
  reasoningEffort?: string;
  onTrace?: (events: readonly AgentTraceEvent[]) => void;
  connect?: AgentConnectionFactory;
  turnTimeoutMs?: number;
}): Promise<LocalHostAgentSession> {
  const workspaceDir = join(
    homedir(),
    ".mcpjam",
    "local-evals",
    "workspaces",
    args.runId,
    `${args.sessionKey}-${args.cli}`,
  );
  mkdirSync(workspaceDir, { recursive: true, mode: 0o700 });

  const store = await AgentSessionStore.open(":memory:");
  const supervisor = args.connect ? null : new AgentCliSupervisor();
  const manager = new AgentSessionManager({
    store,
    connect:
      args.connect ??
      createProcessAgentConnectionFactory({
        launch: (request) => supervisor!.launch(request),
        resolveCli: (id) => resolveAgentCli(id),
        env: () => buildAgentCliEnv(),
      }),
    maxLiveSessions: 4,
    workspaceRoot: workspaceDir,
  });

  const requestedPolicy = args.permissionPolicy ?? "approve";
  const baseConfig: AgentInitialConfig[] = [];
  if (args.model?.trim()) {
    baseConfig.push({ id: "model", value: args.model.trim() });
  }
  // Only Claude Code, Copilot, and Antigravity accept vendor bypass config options; other
  // CLIs (such as Codex) use `approve` at startup and resolve via ACP prompts.
  const startupPolicy: LocalEvalPermissionPolicy =
    requestedPolicy === "bypass" &&
    (args.cli === "claude-code" || args.cli === "copilot" || args.cli === "antigravity")
      ? "bypass"
      : requestedPolicy === "deny"
        ? "deny"
        : "approve";
  if (args.reasoningEffort) {
    baseConfig.push({ id: "reasoning_effort", value: args.reasoningEffort });
  }
  const initialConfig = configForPolicy(baseConfig, startupPolicy, args.cli);
  const serverNames = args.mcpServers.map((s) => s.name);

  const projectId = `leval-${args.runId}`;
  const { session, started } = manager.createSession({
    projectId,
    cli: args.cli,
    cwd: workspaceDir,
    mcpServers: args.mcpServers,
    config: initialConfig,
  });
  try {
    await started;
  } catch (error) {
    if (supervisor) await supervisor.stopAll();
    store.close();
    rmSync(workspaceDir, { recursive: true, force: true });
    throw error;
  }
  const current = manager.getSession(session.id);
  if (!current || isTerminalAgentSessionState(current.state)) {
    const startError = store
      .readEventsAfter(session.id, 0)
      .reverse()
      .find((event) => event.type === "error");
    const detail =
      startError && startError.type === "error"
        ? startError.message
        : `${args.cli} session failed to start (state: ${current?.state ?? "unknown"}).`;
    if (supervisor) await supervisor.stopAll();
    store.close();
    rmSync(workspaceDir, { recursive: true, force: true });
    throw new Error(detail);
  }

  let turnNumber = 0;
  let closed = false;
  const timeoutMs = args.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;

  return {
    async sendTurn(prompt: string): Promise<LocalHostTurn> {
      const fullPrompt =
        turnNumber === 0 && args.systemPrompt.trim()
          ? `${args.systemPrompt.trim()}\n\n${prompt}`
          : prompt;
      turnNumber += 1;

      const startedAt = Date.now();
      let assistantText = "";
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedReadTokens = 0;
      let totalTokens = 0;
      let reportedTurns = 0;
      let reportedModel = args.model?.trim() || undefined;
      let costUsd: number | null = null;
      let turnError: string | null = null;
      const permissions: LocalEvalPermissionsSummary = {
        requested: 0,
        allowed: 0,
        rejected: 0,
        cancelled: 0,
      };

      type TrackedCall = {
        rawTitle: string;
        rawToolName?: string;
        name: string;
        args: unknown;
        ok: boolean;
        completed?: boolean;
        output: unknown;
        startedAt: number;
        ms: number;
      };
      const callsById = new Map<string, TrackedCall>();
      const callOrder: string[] = [];

      const failure = await new Promise<Error | undefined>((resolve) => {
        let settled = false;
        let unsubscribe = () => {};
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubscribe();
          resolve(err);
        };

        const timer = setTimeout(() => {
          finish(new Error(`${args.cli} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);

        const onEvent = (event: AgentTraceEvent) => {
          switch (event.type) {
            case "agent_message_chunk":
              assistantText += event.text;
              break;
            case "tool_call": {
              const name = normalizeAcpToolName(event.title, event.toolName, serverNames);
              const existing = callsById.get(event.toolCallId);
              if (existing) {
                existing.rawTitle = event.title;
                if (event.toolName !== undefined) existing.rawToolName = event.toolName;
                existing.name = name;
                if (event.rawInput !== undefined) existing.args = event.rawInput;
                if (event.status === "failed") existing.ok = false;
                if (event.status === "completed") existing.completed = true;
                if (event.rawOutput !== undefined) existing.output = event.rawOutput;
                else if (event.text !== undefined) existing.output = event.text;
              } else {
                callOrder.push(event.toolCallId);
                callsById.set(event.toolCallId, {
                  rawTitle: event.title,
                  rawToolName: event.toolName,
                  name,
                  args: event.rawInput,
                  ok: event.status !== "failed",
                  completed: event.status === "completed",
                  output: event.rawOutput ?? event.text,
                  startedAt: event.at,
                  ms: 0,
                });
              }
              break;
            }
            case "tool_call_update": {
              let tracked = callsById.get(event.toolCallId);
              if (!tracked) {
                const rawTitle = event.title ?? event.toolName ?? "tool";
                const name = normalizeAcpToolName(rawTitle, event.toolName, serverNames);
                callOrder.push(event.toolCallId);
                tracked = {
                  rawTitle,
                  rawToolName: event.toolName,
                  name,
                  args: event.rawInput,
                  ok: true,
                  output: undefined,
                  startedAt: event.at,
                  ms: 0,
                };
                callsById.set(event.toolCallId, tracked);
              }
              if (event.title !== undefined) tracked.rawTitle = event.title;
              if (event.toolName !== undefined) tracked.rawToolName = event.toolName;
              if (event.title !== undefined || event.toolName !== undefined) {
                tracked.name = normalizeAcpToolName(
                  tracked.rawTitle,
                  tracked.rawToolName,
                  serverNames,
                );
              }
              if (event.rawInput !== undefined) tracked.args = event.rawInput;
              if (event.rawOutput !== undefined) tracked.output = event.rawOutput;
              else if (event.text !== undefined) tracked.output = event.text;
              if (event.status === "failed") tracked.ok = false;
              else if (event.status === "completed") {
                tracked.ok = true;
                tracked.completed = true;
              }
              tracked.ms = Math.max(0, event.at - tracked.startedAt);
              break;
            }
            case "permission_request": {
              permissions.requested += 1;
              const decision = requestedPolicy === "deny" ? "deny" : "allow";
              const optionId = pickPermissionOption(event.options, decision);
              try {
                if (optionId) {
                  manager.decideApproval(session.id, event.requestId, {
                    outcome: "selected",
                    optionId,
                  });
                  if (decision === "allow") permissions.allowed += 1;
                  else permissions.rejected += 1;
                } else {
                  manager.decideApproval(session.id, event.requestId, { outcome: "cancelled" });
                  permissions.cancelled += 1;
                }
              } catch (error) {
                logger.warn("[local-evals] permission policy resolution failed", {
                  cli: args.cli,
                  policy: requestedPolicy,
                  error: String(error),
                });
              }
              break;
            }
            case "usage":
              if (event.model) reportedModel = event.model;
              if (event.cost && event.cost.currency.toUpperCase() === "USD") {
                costUsd = event.cost.amount;
              }
              break;
            case "turn_usage":
              reportedTurns += 1;
              // ACP hosts differ on whether cached reads are included in inputTokens.
              totalTokens +=
                event.totalTokens ??
                (event.inputTokens ?? 0) + (event.outputTokens ?? 0);
              inputTokens += event.inputTokens ?? 0;
              outputTokens += event.outputTokens ?? 0;
              cachedReadTokens += event.cachedReadTokens ?? 0;
              if (!reportedModel && event.models?.[0]?.model) {
                reportedModel = event.models[0].model;
              }
              break;
            case "error":
              turnError = event.message;
              if (event.code === "turn_failed") {
                finish(new Error(event.message));
              }
              break;
            case "turn_end":
              finish(turnError ? new Error(turnError) : undefined);
              break;
            case "state_changed":
              if (isTerminalAgentSessionState(event.state)) {
                finish(new Error(event.reason ?? `${args.cli} session ${event.state}.`));
              }
              break;
            default:
              break;
          }
        };

        unsubscribe = manager.subscribe(
          session.id,
          projectId,
          Number.MAX_SAFE_INTEGER,
          onEvent,
        ).unsubscribe;
        try {
          const { done } = manager.prompt(session.id, fullPrompt);
          void done.then(
            () => finish(turnError ? new Error(turnError) : undefined),
            (error) =>
              finish(error instanceof Error ? error : new Error(String(error))),
          );
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });

      const toolCalls: LocalEvalToolCall[] = callOrder
        .map((id) => callsById.get(id))
        .filter((call): call is TrackedCall => call !== undefined)
        .map((call) => {
          const source = classifyAcpToolSource(
            call.rawTitle,
            call.rawToolName,
            call.args,
            serverNames,
          );
          const toolArgs = unwrapAcpToolInput(call.args);
          const toolOutput = unwrapAcpToolOutput(call.output);
          return {
            name: call.name,
            args: toolArgs,
            ok:
              call.ok &&
              (!failure || call.completed === true) &&
              (source !== "mcp" || !isMcpFailure(call.name, toolOutput)),
            ms: call.ms || Math.max(0, Date.now() - startedAt),
            resultPreview: preview(toolOutput),
            source,
          };
        });

      const turn: LocalHostTurn = {
        text: assistantText.trim(),
        toolCalls,
        turns: Math.max(1, reportedTurns),
        model: reportedModel,
        costUsd,
        permissions,
        usage: {
          inputTokens,
          outputTokens,
          cachedReadTokens,
          totalTokens: reportedTurns ? totalTokens : undefined,
        },
      };
      if (failure) throw new LocalHostTurnError(failure, turn);
      return turn;
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      try {
        await manager.stop(session.id);
      } catch (error) {
        logger.warn("[local-evals] failed to stop local host session", {
          error: String(error),
        });
      }
      if (supervisor) {
        try {
          await supervisor.stopAll();
        } catch (error) {
          logger.warn("[local-evals] failed to stop local host supervisor", {
            error: String(error),
          });
        }
      }
      try {
        args.onTrace?.(store.readEventsAfter(session.id, 0));
      } finally {
        store.close();
        rmSync(workspaceDir, { recursive: true, force: true });
      }
    },
  };
}

export type LocalHostModelOption = {
  value: string;
  name: string;
  description?: string;
};

export type LocalHostModelsResult = {
  cli: AgentCliId;
  currentValue: string | null;
  options: LocalHostModelOption[];
};

const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const MODEL_PROBE_TIMEOUT_MS = 20_000;
const modelCache = new Map<AgentCliId, { expiresAt: number; result: LocalHostModelsResult }>();
const inFlightModelProbes = new Map<AgentCliId, Promise<LocalHostModelsResult>>();

function extractModelConfigOption(
  events: readonly AgentTraceEvent[],
): { currentValue: string | null; options: LocalHostModelOption[] } {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event.type !== "session_config") continue;
    const modelOpt = event.options.find(
      (opt) =>
        opt.type === "select" &&
        (opt.category === "model" || opt.id.toLowerCase() === "model"),
    );
    if (modelOpt && modelOpt.type === "select") {
      return {
        currentValue: modelOpt.currentValue || null,
        options: modelOpt.options.map((entry) => ({
          value: entry.value,
          name: entry.name,
          ...(entry.description ? { description: entry.description } : {}),
        })),
      };
    }
  }
  return { currentValue: null, options: [] };
}

async function runLocalHostModelProbe(
  cli: AgentCliId,
  connect?: AgentConnectionFactory,
): Promise<LocalHostModelsResult> {
  if (!connect && localHostSetupProblem(cli)) {
    return { cli, currentValue: null, options: [] };
  }
  const workspaceDir = join(
    homedir(),
    ".mcpjam",
    "local-evals",
    "probes",
    `${cli}-${Date.now().toString(36)}`,
  );
  mkdirSync(workspaceDir, { recursive: true, mode: 0o700 });
  const store = await AgentSessionStore.open(":memory:");
  const supervisor = connect ? null : new AgentCliSupervisor();
  const manager = new AgentSessionManager({
    store,
    connect:
      connect ??
      createProcessAgentConnectionFactory({
        launch: (request) => supervisor!.launch(request),
        resolveCli: (id) => resolveAgentCli(id),
        env: () => buildAgentCliEnv(),
      }),
    maxLiveSessions: 2,
    workspaceRoot: workspaceDir,
  });

  const { session, started } = manager.createSession({
    projectId: `leval-probe-${cli}`,
    cli,
    cwd: workspaceDir,
    mcpServers: [],
  });
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      started,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error(`${cli} model probe timed out`)),
          MODEL_PROBE_TIMEOUT_MS,
        );
      }),
    ]);
    const extracted = extractModelConfigOption(store.readEventsAfter(session.id, 0));
    return { cli, ...extracted };
  } catch (error) {
    logger.debug("[local-evals] local host model probe failed", {
      cli,
      error: error instanceof Error ? error.message : String(error),
    });
    return { cli, currentValue: null, options: [] };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    try {
      await manager.stop(session.id);
    } catch (error) {
      logger.debug("[local-evals] probe session stop failed", { cli, error: String(error) });
    }
    if (supervisor) {
      try {
        await supervisor.stopAll();
      } catch (error) {
        logger.debug("[local-evals] probe supervisor stop failed", { cli, error: String(error) });
      }
    }
    store.close();
    rmSync(workspaceDir, { recursive: true, force: true });
  }
}

export async function probeLocalHostModels(
  cli: AgentCliId,
  options?: { connect?: AgentConnectionFactory; bypassCache?: boolean },
): Promise<LocalHostModelsResult> {
  if (!options?.bypassCache && !options?.connect) {
    const cached = modelCache.get(cli);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    const pending = inFlightModelProbes.get(cli);
    if (pending) return pending;
  }
  const promise = runLocalHostModelProbe(cli, options?.connect)
    .then((result) => {
      if (!options?.connect && result.options.length > 0) {
        modelCache.set(cli, {
          expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
          result,
        });
      }
      return result;
    })
    .finally(() => {
      inFlightModelProbes.delete(cli);
    });
  if (!options?.connect) {
    inFlightModelProbes.set(cli, promise);
  }
  return promise;
}
