import type {
  AgentClientFrame,
  AgentServerFrame,
} from "@/shared/agent-session-protocol";
import type { AgentTraceEvent } from "@/shared/agent-session-trace";
import type { AgentWebSocketLike } from "../agent-session-socket";

/** A WebSocket stand-in that records what the client sends. */
export class FakeAgentWebSocket implements AgentWebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeAgentWebSocket[] = [];
  readyState: number = FakeAgentWebSocket.CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  sent: AgentClientFrame[] = [];

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeAgentWebSocket.instances.push(this);
  }

  static latest(): FakeAgentWebSocket {
    const ws = FakeAgentWebSocket.instances.at(-1);
    if (!ws) throw new Error("no socket was opened");
    return ws;
  }

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as AgentClientFrame);
  }

  close(code = 1000, reason = ""): void {
    this.readyState = FakeAgentWebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }

  open(): void {
    this.readyState = FakeAgentWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  emit(frame: AgentServerFrame): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(frame) }),
    );
  }

  emitEvent(event: AgentTraceEvent): void {
    this.emit({
      sessionId: event.sessionId,
      channel: "chat",
      seq: event.seq,
      payload: { type: "event", event },
    });
  }
}

export function fakeWsFactory(
  url: string,
  protocols: string[],
): FakeAgentWebSocket {
  return new FakeAgentWebSocket(url, protocols);
}
