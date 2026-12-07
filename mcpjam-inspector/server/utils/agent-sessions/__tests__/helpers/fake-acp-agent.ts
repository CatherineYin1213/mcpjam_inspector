/**
 * An in-memory ACP agent for tests: the SDK's own agent-side app, connected
 * to the Inspector's client over in-memory streams. No process is started.
 */
import {
  agent as acpAgent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type AgentContext,
  type LoadSessionRequest,
  type NewSessionRequest,
  type PermissionOption,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionModeState,
  type SessionUpdate,
  type StopReason,
  type Usage,
  type Stream,
} from "@agentclientprotocol/sdk";

export interface FakeTurn {
  text: string;
  signal: AbortSignal;
  update: (update: SessionUpdate) => Promise<void>;
  notifyCopilotEvent: (event: {
    type: string;
    data?: unknown;
    agentId?: string;
  }) => Promise<void>;
  requestPermission: (
    toolCallId: string,
    title: string,
    options: PermissionOption[],
  ) => Promise<RequestPermissionResponse>;
}

export interface FakeAgentState {
  newSessions: NewSessionRequest[];
  loadSessions: LoadSessionRequest[];
  restoredSessions: string[];
  cancels: number;
  /** `session/set_config_option` calls, as `[configId, value]`. */
  configSets: Array<[string, string | boolean]>;
  /** `session/set_mode` calls. */
  modeSets: string[];
}

export interface FakeAgentOptions {
  restore?: "resume" | "load";
  failNewSession?: string;
  loadSession?: boolean;
  /** Extra fields on every `session/prompt` response (usage, `_meta`). */
  promptResponse?: { usage?: Usage; _meta?: Record<string, unknown> };
  /** Settings returned from `session/new`, Claude Code style. */
  configOptions?: SessionConfigOption[];
  /** Legacy session modes returned from `session/new`. */
  modes?: SessionModeState;
}

export const ALLOW_DENY: PermissionOption[] = [
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "deny", name: "Deny", kind: "reject_once" },
];

/**
 * Serve a fake agent on `stream`. `onPrompt` scripts each turn; a turn that
 * waits on `signal` is ended by a `session/cancel`.
 */
export function serveFakeAgent(
  stream: Stream,
  onPrompt: (turn: FakeTurn) => Promise<StopReason>,
  options: FakeAgentOptions = {},
): FakeAgentState {
  const state: FakeAgentState = {
    newSessions: [],
    loadSessions: [],
    restoredSessions: [],
    cancels: 0,
    configSets: [],
    modeSets: [],
  };
  let turnAbort: AbortController | null = null;
  let activeSessionId = "agent-session-1";
  let configOptions = options.configOptions
    ? structuredClone(options.configOptions)
    : undefined;

  const bindTurn = (client: AgentContext, text: string): FakeTurn => {
    turnAbort = new AbortController();
    return {
      text,
      signal: turnAbort.signal,
      update: (update) =>
        client.notify(methods.client.session.update, {
          sessionId: activeSessionId,
          update,
        }),
      notifyCopilotEvent: (event) =>
        client.notify("github.com/copilot/sessionEvent", {
          sessionId: activeSessionId,
          ...event,
        }),
      requestPermission: (toolCallId, title, permissionOptions) =>
        client.request(methods.client.session.requestPermission, {
          sessionId: activeSessionId,
          toolCall: { toolCallId, title },
          options: permissionOptions,
        }),
    };
  };

  acpAgent({ name: "fake-agent" })
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: Boolean(options.loadSession || options.restore === "load"),
        ...(options.restore === "resume"
          ? { sessionCapabilities: { resume: {} } }
          : {}),
      },
    }))
    .onRequest(methods.agent.session.new, ({ params }) => {
      state.newSessions.push(params);
      if (options.failNewSession) throw new Error(options.failNewSession);
      return {
        sessionId: activeSessionId,
        ...(configOptions ? { configOptions } : {}),
        ...(options.modes ? { modes: options.modes } : {}),
      };
    })
    .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
      state.configSets.push([params.configId, params.value]);
      const value = params.value;
      configOptions = (configOptions ?? []).map((option): SessionConfigOption => {
        if (option.id !== params.configId) return option;
        if (option.type === "boolean" && typeof value === "boolean") {
          return { ...option, currentValue: value };
        }
        if (option.type === "select" && typeof value === "string") {
          return { ...option, currentValue: value };
        }
        return option;
      });
      return { configOptions };
    })
    .onRequest(methods.agent.session.setMode, ({ params }) => {
      state.modeSets.push(params.modeId);
      return {};
    })
    .onRequest(methods.agent.session.resume, ({ params }) => {
      state.restoredSessions.push(params.sessionId);
      activeSessionId = params.sessionId;
      return {
        ...(configOptions ? { configOptions } : {}),
        ...(options.modes ? { modes: options.modes } : {}),
      };
    })
    .onRequest(methods.agent.session.load, async ({ params, client }) => {
      state.loadSessions.push(params);
      state.restoredSessions.push(params.sessionId);
      activeSessionId = params.sessionId;
      if (options.restore === "load") {
        await client.notify(methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "historical reply" },
          },
        });
      }
      return {
        ...(configOptions ? { configOptions } : {}),
        ...(options.modes ? { modes: options.modes } : {}),
      };
    })
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      const first = params.prompt[0];
      const text = first && first.type === "text" ? first.text : "";
      const stopReason = await onPrompt(bindTurn(client, text));
      return { stopReason, ...options.promptResponse };
    })
    .onNotification(methods.agent.session.cancel, () => {
      state.cancels += 1;
      turnAbort?.abort();
    })
    .connect(stream);
  return state;
}

/** A pair of message-level streams, one per side. */
export function inMemoryStreamPair(): { client: Stream; agent: Stream } {
  const toAgent = new TransformStream();
  const toClient = new TransformStream();
  return {
    client: { writable: toAgent.writable, readable: toClient.readable },
    agent: { writable: toClient.writable, readable: toAgent.readable },
  };
}

/**
 * Byte-level pipes shaped like a child's stdio, with the fake agent speaking
 * newline-delimited JSON on the far end.
 */
export function inMemoryStdio(): {
  stdin: WritableStream<Uint8Array>;
  stdout: ReadableStream<Uint8Array>;
  agentStream: Stream;
} {
  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
  const agentToClient = new TransformStream<Uint8Array, Uint8Array>();
  return {
    stdin: clientToAgent.writable,
    stdout: agentToClient.readable,
    agentStream: ndJsonStream(agentToClient.writable, clientToAgent.readable),
  };
}

/** Resolves once `signal` aborts. */
export function aborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
