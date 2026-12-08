/**
 * The Inspector's side of one ACP (Agent Client Protocol) connection.
 *
 * Wraps `@agentclientprotocol/sdk`'s client app over a JSON-RPC stream (the
 * CLI's stdio in production, an in-memory pair in tests): `initialize`, one
 * `session/new` or a saved session restore, then `session/prompt` turns. Everything the agent reports
 * comes out of `onEvent` already normalized, including the agent's
 * permission requests and their resolution, so the caller never sees ACP.
 *
 * The client advertises no filesystem or terminal capability: the agent reads
 * and writes files and runs commands itself, as the user, and asks before it
 * does through `session/request_permission`.
 *
 * The client also keeps the session's current settings (ACP config options,
 * plus legacy session modes folded into a `mode` option) and reports the
 * whole set as one `session_config` event whenever any of them changes, so a
 * replay never needs to merge partial updates.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  client as acpClient,
  methods,
  PROTOCOL_VERSION,
  type ClientConnection,
  type LoadSessionResponse,
  type McpServer,
  type NewSessionResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type ResumeSessionResponse,
  type Stream,
} from "@agentclientprotocol/sdk";
import type { AgentMcpServer } from "../../../shared/agent-session-protocol.js";
import type {
  AgentApprovalOutcome,
  AgentConfigOption,
  AgentStopReason,
  AgentTraceEventBody,
} from "../../../shared/agent-session-trace.js";
import {
  applyModeToConfig,
  MODE_OPTION_ID,
  normalizeConfigOptions,
  normalizeCopilotSessionEvent,
  normalizePermissionRequest,
  normalizeSessionUpdate,
  normalizeTurnUsage,
  withModelOption,
  withModeOption,
  type LegacyModelState,
} from "./trace-normalizer.js";

const COPILOT_SESSION_EVENT_METHOD = "github.com/copilot/sessionEvent";
const MODEL_SLUG_PATTERN = /^[a-zA-Z0-9._:/-]{1,128}$/;

/** A setting the agent did not offer, or a value it does not accept. */
export class AgentConfigError extends Error {}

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
  private config: AgentConfigOption[] = [];
  /** True when the mode option was built from legacy `modes`. */
  private legacyModes = false;
  /** True when the model option uses ACP `session/set_model` instead of `session/set_config_option`. */
  private legacyModels = false;
  private legacyModelOption: Extract<AgentConfigOption, { type: "select" }> | null =
    null;

  constructor(options: AcpClientOptions) {
    this.onEvent = options.onEvent;
    this.newRequestId = options.newRequestId ?? randomUUID;
    this.connection = acpClient({ name: "mcpjam-inspector" })
      .onNotification(methods.client.session.update, ({ params }) => {
        if (params.sessionId !== this.agentSessionId) return;
        const update = params.update;
        if (update.sessionUpdate === "current_mode_update") {
          this.applyMode(update.currentModeId);
          return;
        }
        const event = normalizeSessionUpdate(update);
        if (event?.type === "session_config") {
          this.replaceConfig(event.options);
          return;
        }
        if (event) this.onEvent(event);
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

  /** Initialize and open or restore a conversation. Returns the native session ID. */
  async start(options: {
    cwd: string;
    mcpServers: readonly AgentMcpServer[];
    resumeSessionId?: string;
    /**
     * When true (only for sessions with no conversation turns yet), fall back
     * to `session/new` if the CLI reports that the saved native session was
     * never persisted ("Resource not found").
     */
    fallbackToNewOnNotFound?: boolean;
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
    let session: NewSessionResponse;
    if (options.resumeSessionId) {
      const capabilities = initialized.agentCapabilities;
      const params = {
        sessionId: options.resumeSessionId,
        cwd: options.cwd,
        mcpServers: options.mcpServers.map(toAcpMcpServer),
      };
      // The Inspector already has the transcript. Prefer resume without replay;
      // load's history notifications are ignored until the native ID is set.
      if (
        !capabilities?.sessionCapabilities?.resume &&
        !capabilities?.loadSession
      ) {
        throw new Error("This agent does not support restoring saved sessions.");
      }
      try {
        const restored = capabilities?.sessionCapabilities?.resume
          ? await this.connection.agent.request<ResumeSessionResponse>(
              methods.agent.session.resume,
              params,
            )
          : await this.connection.agent.request<LoadSessionResponse>(
              methods.agent.session.load,
              params,
            );
        session = { ...restored, sessionId: options.resumeSessionId };
      } catch (error) {
        if (options.fallbackToNewOnNotFound) {
          session = await this.connection.agent.request(
            methods.agent.session.new,
            {
              cwd: options.cwd,
              mcpServers: options.mcpServers.map(toAcpMcpServer),
            },
          );
        } else {
          throw error;
        }
      }
    } else {
      session = await this.connection.agent.request(
        methods.agent.session.new,
        {
          cwd: options.cwd,
          mcpServers: options.mcpServers.map(toAcpMcpServer),
        },
      );
    }
    this.agentSessionId = session.sessionId;
    this.publishInitialConfig(
      session.configOptions,
      session.modes,
      readLegacyModels(session),
    );
    return session.sessionId;
  }

  /**
   * Change one session setting. Legacy modes go through `session/set_mode`,
   * legacy/Copilot models through `session/set_model`, and everything else
   * through `session/set_config_option`, whose reply is the agent's full new
   * set of settings.
   */
  async setConfigOption(
    configId: string,
    value: string | boolean,
  ): Promise<void> {
    const sessionId = this.requireSession();
    const option = this.config.find((entry) => entry.id === configId);

    // Allow switching Copilot CLI's model via session/set_model even when the
    // agent omitted a `model` entry in `configOptions`, while strictly
    // validating all advertised options and rejecting unknown configIds.
    if (!option) {
      if (
        configId === "model" &&
        typeof value === "string" &&
        MODEL_SLUG_PATTERN.test(value)
      ) {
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
        this.legacyModels = true;
        this.legacyModelOption = {
          type: "select",
          id: "model",
          name: "Model",
          category: "model",
          currentValue: value,
          options: synthesizedOptions,
        };
        this.replaceConfig(this.config);
        return;
      }
      throw new AgentConfigError(
        `The agent has no setting called ${configId}.`,
      );
    }

    if (option.type === "boolean") {
      if (typeof value !== "boolean") {
        throw new AgentConfigError(`${option.name} takes true or false.`);
      }
      const response = await this.connection.agent.request(
        methods.agent.session.setConfigOption,
        { sessionId, configId, type: "boolean", value },
      );
      this.replaceConfig(normalizeConfigOptions(response.configOptions));
      return;
    }

    if (
      typeof value !== "string" ||
      (!(this.legacyModels && configId === "model" && MODEL_SLUG_PATTERN.test(value)) &&
        !option.options.some((entry) => entry.value === value))
    ) {
      throw new AgentConfigError(
        `${String(value)} is not a ${option.name} the agent offers.`,
      );
    }

    if (this.legacyModes && configId === MODE_OPTION_ID) {
      await this.connection.agent.request(methods.agent.session.setMode, {
        sessionId,
        modeId: value,
      });
      this.applyMode(value);
      return;
    }

    if (this.legacyModels && configId === "model") {
      await this.connection.agent.request<Record<string, unknown>>(
        "session/set_model",
        { sessionId, modelId: value },
      );
      const nextOptions = option.options.some((c) => c.value === value)
        ? option.options
        : [...option.options, { value, name: value }];
      this.legacyModelOption = {
        ...option,
        currentValue: value,
        options: nextOptions,
      };
      this.replaceConfig(this.config.filter((entry) => entry.id !== "model"));
      return;
    }

    const response = await this.connection.agent.request(
      methods.agent.session.setConfigOption,
      { sessionId, configId, value },
    );
    this.replaceConfig(normalizeConfigOptions(response.configOptions));
  }

  /** One turn. Resolves with the stop reason once the agent is done. */
  async prompt(text: string): Promise<AgentStopReason> {
    const sessionId = this.requireSession();
    const response = await this.connection.agent.request(
      methods.agent.session.prompt,
      { sessionId, prompt: [{ type: "text", text }] },
    );
    const usage = normalizeTurnUsage(response);
    if (usage) this.onEvent(usage);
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

  private replaceConfig(options: AgentConfigOption[]): void {
    // Agents that report legacy modes or models keep them across config updates.
    const modeOption = this.legacyModes
      ? this.config.find((entry) => entry.id === MODE_OPTION_ID)
      : undefined;
    let next =
      modeOption && !options.some((entry) => entry.category === "mode")
        ? [...options, modeOption]
        : options;
    if (
      this.legacyModelOption &&
      !next.some((entry) => entry.id === "model" || entry.category === "model")
    ) {
      next = [this.legacyModelOption, ...next];
    }
    if (next.length === 0 && this.config.length === 0) return;
    if (JSON.stringify(next) === JSON.stringify(this.config)) return;
    this.config = next;
    this.onEvent({ type: "session_config", options: next });
  }

  private applyMode(modeId: string): void {
    const next = applyModeToConfig(this.config, modeId);
    if (!next) return;
    this.config = next;
    this.onEvent({ type: "session_config", options: next });
  }

  private requireSession(): string {
    if (!this.agentSessionId) {
      throw new Error("The agent session has not been started.");
    }
    return this.agentSessionId;
  }

  private publishInitialConfig(
    configOptions: Parameters<typeof normalizeConfigOptions>[0] | null | undefined,
    modes: Parameters<typeof withModeOption>[1],
    models: LegacyModelState | null,
  ): void {
    const reported = normalizeConfigOptions(configOptions ?? []);
    const withModes = withModeOption(reported, modes);
    const withModels = withModelOption(withModes, models);
    this.legacyModes = withModes !== reported;
    this.legacyModels = withModels !== withModes;
    const synthesizedModel = this.legacyModels
      ? withModels.find(
          (opt): opt is Extract<AgentConfigOption, { type: "select" }> =>
            opt.id === "model" && opt.type === "select",
        ) ?? null
      : null;
    this.legacyModelOption = synthesizedModel;
    this.replaceConfig(withModels);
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
