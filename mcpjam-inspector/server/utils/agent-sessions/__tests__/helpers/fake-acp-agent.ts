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
  configChanges: Array<{ configId: string; value: string }>;
  cancels: number;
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
  options: {
    failNewSession?: string;
    loadSession?: boolean;
    configOptions?: SessionConfigOption[];
    modes?: SessionModeState;
  } = {},
): FakeAgentState {
  const state: FakeAgentState = {
    newSessions: [],
    loadSessions: [],
    configChanges: [],
    cancels: 0,
  };
  let turnAbort: AbortController | null = null;
  let activeSessionId = "agent-session-1";
  let currentConfigOptions = options.configOptions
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
        ...(options.loadSession ? { loadSession: true } : {}),
      },
    }))
    .onRequest(methods.agent.session.new, ({ params }) => {
      state.newSessions.push(params);
      if (options.failNewSession) throw new Error(options.failNewSession);
      return {
        sessionId: activeSessionId,
        ...(currentConfigOptions ? { configOptions: currentConfigOptions } : {}),
        ...(options.modes ? { modes: options.modes } : {}),
      };
    })
    .onRequest(methods.agent.session.load, ({ params }) => {
      state.loadSessions.push(params);
      activeSessionId = params.sessionId;
      return {
        ...(currentConfigOptions ? { configOptions: currentConfigOptions } : {}),
        ...(options.modes ? { modes: options.modes } : {}),
      };
    })
    .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
      state.configChanges.push({
        configId: params.configId,
        value: params.value,
      });
      if (currentConfigOptions) {
        currentConfigOptions = currentConfigOptions.map((option) =>
          option.id === params.configId && option.type === "select"
            ? { ...option, currentValue: params.value }
            : option,
        );
      }
      return { configOptions: currentConfigOptions ?? [] };
    })
    .onRequest(methods.agent.session.setMode, ({ params }) => {
      state.configChanges.push({ configId: "mode", value: params.modeId });
      return {};
    })
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      const first = params.prompt[0];
      const text = first && first.type === "text" ? first.text : "";
      const stopReason = await onPrompt(bindTurn(client, text));
      return { stopReason };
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
