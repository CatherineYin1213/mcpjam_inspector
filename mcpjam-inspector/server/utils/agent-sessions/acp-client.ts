/**
 * The Inspector's side of one ACP (Agent Client Protocol) connection.
 *
 * Wraps `@agentclientprotocol/sdk`'s client app over a JSON-RPC stream (the
 * CLI's stdio in production, an in-memory pair in tests): `initialize`, one
 * `session/new`, then `session/prompt` turns. Everything the agent reports
 * comes out of `onEvent` already normalized, including the agent's
 * permission requests and their resolution, so the caller never sees ACP.
 *
 * The client advertises no filesystem or terminal capability: the agent reads
 * and writes files and runs commands itself, as the user, and asks before it
 * does through `session/request_permission`.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  client as acpClient,
  methods,
  PROTOCOL_VERSION,
  type ClientConnection,
  type McpServer,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type Stream,
} from "@agentclientprotocol/sdk";
import type { AgentMcpServer } from "../../../shared/agent-session-protocol.js";
import type {
  AgentApprovalOutcome,
  AgentSessionConfigOption,
  AgentStopReason,
  AgentTraceEventBody,
} from "../../../shared/agent-session-trace.js";
import {
  normalizeCopilotSessionEvent,
  normalizePermissionRequest,
  normalizePromptUsage,
  normalizeSessionConfigOptions,
  normalizeSessionUpdate,
  type LegacyModelState,
} from "./trace-normalizer.js";

const COPILOT_SESSION_EVENT_METHOD = "github.com/copilot/sessionEvent";
const MODEL_SLUG_PATTERN = /^[a-zA-Z0-9._:/-]{1,128}$/;

/** Thrown when a client asks to change a setting or value the agent did not offer. */
export class InvalidAgentConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidAgentConfigError";
  }
}

const LegacyModelStateSchema = z.object({
  currentModelId: z.string().min(1),
  availableModels: z.array(
    z.object({
      modelId: z.string().min(1),
      name: z.string().min(1),
      description: z.string().nullable().optional(),
    }),
  ),
});

function readLegacyModels(raw: unknown): LegacyModelState | null {
  if (!raw || typeof raw !== "object" || !("models" in raw)) return null;
  const parsed = LegacyModelStateSchema.safeParse(
    (raw as { models?: unknown }).models,
  );
  return parsed.success ? parsed.data : null;
}
const CopilotSessionEventParamsSchema = z.object({
  sessionId: z.string(),
  type: z.string(),
  data: z.unknown().optional(),
  agentId: z.string().optional(),
});

export interface AcpClientOptions {
  stream: Stream;
  /** Every normalized event, in the order the agent produced it. */
  onEvent: (event: AgentTraceEventBody) => void;
  /** Test seam for permission request ids. */
  newRequestId?: () => string;
}

interface PendingPermission {
  optionIds: ReadonlySet<string>;
  resolve: (response: RequestPermissionResponse) => void;
}

export function toAcpMcpServer(server: AgentMcpServer): McpServer {
  if (server.type === "http") {
    return {
      type: "http",
      name: server.name,
      url: server.url,
      headers: server.headers,
    };
  }
  return {
    name: server.name,
    command: server.command,
    args: server.args,
    env: server.env,
  };
}

export class AcpClient {
  private readonly connection: ClientConnection;
  private readonly onEvent: (event: AgentTraceEventBody) => void;
  private readonly newRequestId: () => string;
  private readonly pending = new Map<string, PendingPermission>();
  private agentSessionId: string | null = null;
  private configOptions: AgentSessionConfigOption[] = [];
  private usesLegacyModes = false;
  private usesLegacyModels = false;
  private legacyModelOption: AgentSessionConfigOption | null = null;

  constructor(options: AcpClientOptions) {
    this.onEvent = options.onEvent;
    this.newRequestId = options.newRequestId ?? randomUUID;
    this.connection = acpClient({ name: "mcpjam-inspector" })
      .onNotification(methods.client.session.update, ({ params }) => {
        if (params.sessionId !== this.agentSessionId) return;
        if (params.update.sessionUpdate === "current_mode_update") {
          this.applyLegacyModeUpdate(params.update.currentModeId);
          return;
        }
        const event = normalizeSessionUpdate(params.update);
        if (!event) return;
        if (event.type === "session_config") {
          const merged = this.mergeLegacyModelOption(event.options);
          this.configOptions = merged;
          this.usesLegacyModes = false;
          this.onEvent({ type: "session_config", options: merged });
          return;
        }
        this.onEvent(event);
      })
      .onNotification(
        COPILOT_SESSION_EVENT_METHOD,
        (raw) => CopilotSessionEventParamsSchema.parse(raw),
        ({ params }) => {
          if (params.sessionId !== this.agentSessionId) return;
          const event = normalizeCopilotSessionEvent(params);
          if (event) this.onEvent(event);
        },
      )
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
        this.awaitPermission(params, signal),
      )
      .connect(options.stream);
  }

  /** Resolves when the underlying connection closes, for any reason. */
  get closed(): Promise<void> {
    return this.connection.closed;
  }

  /** Initialize and open or restore a conversation. Returns the native session id. */
  async start(options: {
    cwd: string;
    mcpServers: readonly AgentMcpServer[];
    resumeSessionId?: string;
  }): Promise<string> {
    const initialized = await this.connection.agent.request(
      methods.agent.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          _meta: {
            "github.com/copilot": {
              interactive: true,
              events: ["assistant.turn_start", "assistant.idle", "session.idle"],
            },
          },
        },
        clientInfo: {
          name: "mcpjam-inspector",
          title: "MCPJam Inspector",
          version: process.env.MCPJAM_INSPECTOR_VERSION ?? "dev",
        },
      },
    );

    if (options.resumeSessionId) {
      const capabilities = initialized.agentCapabilities;
      const params = {
        sessionId: options.resumeSessionId,
        cwd: options.cwd,
        mcpServers: options.mcpServers.map(toAcpMcpServer),
      };
      // The Inspector already persisted the transcript. Prefer resume without
      // replay; load's replay notifications are ignored until agentSessionId is set.
      let restored:
        | {
            configOptions?: Parameters<typeof normalizeSessionConfigOptions>[0];
            modes?: Parameters<typeof normalizeSessionConfigOptions>[1];
          }
        | undefined;
      if (capabilities?.sessionCapabilities?.resume) {
        restored = await this.connection.agent.request(
          methods.agent.session.resume,
          params,
        );
      } else if (capabilities?.loadSession) {
        restored = await this.connection.agent.request(
          methods.agent.session.load,
          params,
        );
      } else {
        throw new Error(
          "This agent does not support restoring saved sessions.",
        );
      }
      this.agentSessionId = options.resumeSessionId;
      this.publishInitialConfig(
        restored?.configOptions,
        restored?.modes,
        readLegacyModels(restored),
      );
      return options.resumeSessionId;
    }

    const session = await this.connection.agent.request(
      methods.agent.session.new,
      {
        cwd: options.cwd,
        mcpServers: options.mcpServers.map(toAcpMcpServer),
      },
    );
    this.agentSessionId = session.sessionId;
    this.publishInitialConfig(
      session.configOptions,
      session.modes,
      readLegacyModels(session),
    );
    return session.sessionId;
  }

  /** Update a live session config option (e.g. model, mode, or permissions). */
  async setConfigOption(configId: string, value: string): Promise<void> {
    const sessionId = this.requireSession();
    const existing = this.configOptions.find((opt) => opt.id === configId);

    // Allow switching Copilot CLI's model via session/set_model even when the
    // agent omitted a `model` entry in `configOptions`, while strictly
    // validating all advertised options and rejecting unknown configIds.
    if (!existing) {
      if (configId === "model" && MODEL_SLUG_PATTERN.test(value)) {
        await this.connection.agent.request<Record<string, unknown>>(
          "session/set_model",
          { sessionId, modelId: value },
        );
        const synthesizedOptions =
          value === "auto"
            ? [{ value: "auto", name: "Auto (Copilot default)" }]
            : [
                { value: "auto", name: "Auto (Copilot default)" },
                { value, name: value },
              ];
        const synthesized: AgentSessionConfigOption = {
          id: "model",
          name: "Model",
          category: "model",
          currentValue: value,
          options: synthesizedOptions,
        };
        this.usesLegacyModels = true;
        this.legacyModelOption = synthesized;
        const merged = this.mergeLegacyModelOption(this.configOptions);
        this.configOptions = merged;
        this.onEvent({ type: "session_config", options: merged });
        return;
      }
      throw new InvalidAgentConfigError(
        `Setting "${configId}" is not offered by this agent.`,
      );
    }

    if (
      !(this.usesLegacyModels && configId === "model" && MODEL_SLUG_PATTERN.test(value)) &&
      !existing.options.some((choice) => choice.value === value)
    ) {
      throw new InvalidAgentConfigError(
        `Value "${value}" is not offered for setting "${configId}".`,
      );
    }

    if (this.usesLegacyModes && configId === "mode") {
      await this.connection.agent.request(methods.agent.session.setMode, {
        sessionId,
        modeId: value,
      });
      this.applyLegacyModeUpdate(value);
      return;
    }

    if (this.usesLegacyModels && configId === "model") {
      await this.connection.agent.request<Record<string, unknown>>(
        "session/set_model",
        { sessionId, modelId: value },
      );
      const nextOptions = existing.options.some((c) => c.value === value)
        ? existing.options
        : [...existing.options, { value, name: value }];
      this.legacyModelOption = {
        ...existing,
        currentValue: value,
        options: nextOptions,
      };
      const merged = this.mergeLegacyModelOption(this.configOptions);
      this.configOptions = merged;
      this.onEvent({ type: "session_config", options: merged });
      return;
    }

    const response = await this.connection.agent.request(
      methods.agent.session.setConfigOption,
      { sessionId, configId, value },
    );
    const options = this.mergeLegacyModelOption(
      normalizeSessionConfigOptions(response.configOptions),
    );
    if (options.length > 0) {
      this.configOptions = options;
      this.usesLegacyModes = false;
      this.onEvent({ type: "session_config", options });
    }
  }

  /** One turn. Resolves with the stop reason once the agent is done. */
  async prompt(text: string): Promise<AgentStopReason> {
    const sessionId = this.requireSession();
    const response = await this.connection.agent.request(
      methods.agent.session.prompt,
      { sessionId, prompt: [{ type: "text", text }] },
    );
    const turnUsage = normalizePromptUsage(response.usage);
    if (turnUsage) {
      this.onEvent(turnUsage);
    }
    return response.stopReason;
  }

  /**
   * Answer a pending permission request. False when there is no such request
   * or the option is not one the agent offered.
   */
  respondToPermission(requestId: string, outcome: AgentApprovalOutcome): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) return false;
    if (outcome.outcome === "selected" && !entry.optionIds.has(outcome.optionId)) {
      return false;
    }
    this.settle(requestId, outcome);
    return true;
  }

  /**
   * Cancel the turn in flight. ACP requires the client to answer every
   * pending permission request with `cancelled` once it has cancelled.
   */
  async cancel(): Promise<void> {
    if (!this.agentSessionId) return;
    await this.connection.agent.notify(methods.agent.session.cancel, {
      sessionId: this.agentSessionId,
    });
    this.cancelPending();
  }

  close(): void {
    this.cancelPending();
    this.connection.close();
  }

  private requireSession(): string {
    if (!this.agentSessionId) {
      throw new Error("The agent session has not been started.");
    }
    return this.agentSessionId;
  }

  private publishInitialConfig(
    configOptions: Parameters<typeof normalizeSessionConfigOptions>[0],
    modes: Parameters<typeof normalizeSessionConfigOptions>[1],
    models: LegacyModelState | null,
  ): void {
    const nativeHasModel = Boolean(
      configOptions?.some(
        (opt) => opt.id === "model" || opt.category === "model",
      ),
    );
    const options = normalizeSessionConfigOptions(configOptions, modes, models);
    if (options.length === 0) return;
    this.configOptions = options;
    this.usesLegacyModes = !(configOptions && configOptions.length > 0);
    this.usesLegacyModels = !nativeHasModel && Boolean(models?.availableModels.length);
    this.legacyModelOption = this.usesLegacyModels
      ? (options.find((opt) => opt.id === "model") ?? null)
      : null;
    this.onEvent({ type: "session_config", options });
  }

  private mergeLegacyModelOption(
    options: AgentSessionConfigOption[],
  ): AgentSessionConfigOption[] {
    if (!this.legacyModelOption) return options;
    if (options.some((opt) => opt.id === "model" || opt.category === "model")) {
      return options;
    }
    return [this.legacyModelOption, ...options];
  }

  private applyLegacyModeUpdate(modeId: string): void {
    const index = this.configOptions.findIndex((opt) => opt.id === "mode");
    if (index === -1) return;
    const next = this.configOptions.map((opt, i) =>
      i === index ? { ...opt, currentValue: modeId } : opt,
    );
    this.configOptions = next;
    this.onEvent({ type: "session_config", options: next });
  }

  private awaitPermission(
    params: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const requestId = this.newRequestId();
    const response = new Promise<RequestPermissionResponse>((resolve) => {
      this.pending.set(requestId, {
        optionIds: new Set(params.options.map((option) => option.optionId)),
        resolve,
      });
    });
    this.onEvent(normalizePermissionRequest(requestId, params));
    signal.addEventListener(
      "abort",
      () => this.settle(requestId, { outcome: "cancelled" }),
      { once: true },
    );
    return response;
  }

  private settle(requestId: string, outcome: AgentApprovalOutcome): void {
    const entry = this.pending.get(requestId);
    if (!entry) return;
    this.pending.delete(requestId);
    this.onEvent({ type: "permission_resolved", requestId, outcome });
    entry.resolve({ outcome });
  }

  private cancelPending(): void {
    for (const requestId of [...this.pending.keys()]) {
      this.settle(requestId, { outcome: "cancelled" });
    }
  }
}
