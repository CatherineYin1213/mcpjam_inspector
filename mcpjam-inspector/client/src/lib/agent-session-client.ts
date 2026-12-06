import {
  AgentClientFrameSchema,
  AgentServerFrameSchema,
  CLIENT_MESSAGE_CHANNEL,
  type AgentAvailability,
  type AgentClientMessage,
  type AgentSessionSummary,
} from "@/shared/agent-session-protocol";
import type { AgentApprovalOutcome } from "@/shared/agent-session-trace";
import {
  loadStoredLocalComputerConsent,
  subscribeLocalComputerConsent,
} from "./local-computer-consent";
import {
  applyAgentEvent,
  emptyAgentView,
  type AgentSessionView,
} from "./agent-session-view";
import {
  AgentConnectionError,
  mintAgentSessionNonce,
  openAgentSessionSocket,
  loadAgentSessionId,
  saveAgentSessionId,
} from "./agent-session-transport";

export interface AgentClientSnapshot {
  connection: "offline" | "connecting" | "restoring" | "connected";
  session: AgentSessionSummary | null;
  agents: AgentAvailability[] | null;
  defaultWorkingDirectory: string | null;
  view: AgentSessionView;
  error: string | null;
  recoveryError: string | null;
  draft: string;
  pending: "create" | "prompt" | "cancel" | "stop" | null;
  deciding: string[];
}

export interface AgentSocket {
  readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

interface Dependencies {
  mintNonce: (projectId: string) => Promise<string>;
  openSocket: (nonce: string) => AgentSocket;
  loadSession?: (projectId: string) => string | null;
  saveSession?: (projectId: string, id: string | null) => boolean;
  hasConsent?: () => boolean;
  subscribeConsent?: (listener: () => void) => () => void;
}

/** One project-scoped controller. Disconnecting never resends a user's command. */
export class AgentSessionClient {
  private snapshot: AgentClientSnapshot = {
    connection: "offline",
    session: null,
    agents: null,
    defaultWorkingDirectory: null,
    view: emptyAgentView(),
    error: null,
    recoveryError: null,
    draft: "",
    pending: null,
    deciding: [],
  };
  private listeners = new Set<() => void>();
  private socket: AgentSocket | null = null;
  private generation = 0;
  private seq = 0;
  private createRequest: string | null = null;
  private requests = new Map<number, AgentClientMessage>();
  private sessionId: string | null = null;
  private sentPrompt: string | null = null;
  private restoreRequested = false;
  private nextSessionCwd: string | null = null;
  private unsubscribeConsent: (() => void) | null = null;

  constructor(
    private projectId: string,
    private deps: Dependencies = {
      mintNonce: mintAgentSessionNonce,
      openSocket: openAgentSessionSocket,
      loadSession: loadAgentSessionId,
      saveSession: saveAgentSessionId,
      hasConsent: () => loadStoredLocalComputerConsent() !== null,
      subscribeConsent: subscribeLocalComputerConsent,
    },
  ) {
    this.sessionId = deps.loadSession?.(projectId) ?? null;
  }

  getSnapshot = (): AgentClientSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.disconnect();
    };
  };
  /** Only the selected, consented Codex pane should reconnect automatically. */
  subscribeAndReconnect = (listener: () => void): (() => void) => {
    const unsubscribe = this.subscribe(listener);
    if (this.sessionId && this.snapshot.connection === "offline")
      void this.connect();
    return unsubscribe;
  };
  private update(patch: Partial<AgentClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  setDraft = (draft: string): void => this.update({ draft });

  disconnect(): void {
    ++this.generation;
    this.unsubscribeConsent?.();
    this.unsubscribeConsent = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.requests.clear();
    this.nextSessionCwd = null;
    this.update({ connection: "offline", pending: null, deciding: [] });
  }

  async connect(): Promise<void> {
    this.disconnect();
    if (!this.checkConsent()) return;
    this.unsubscribeConsent =
      this.deps.subscribeConsent?.(() => this.checkConsent()) ?? null;
    this.restoreRequested = false;
    const generation = this.generation;
    this.update({ connection: "connecting", error: null, agents: null });
    try {
      const nonce = await this.deps.mintNonce(this.projectId);
      if (generation !== this.generation) return;
      const socket = this.deps.openSocket(nonce);
      this.socket = socket;
      socket.onopen = () => {
        if (generation === this.generation) this.send({ type: "list_agents" });
      };
      socket.onmessage = (message) => {
        if (generation !== this.generation) return;
        try {
          const frame = AgentServerFrameSchema.safeParse(
            JSON.parse(message.data),
          );
          if (!frame.success) {
            this.failProtocol();
            return;
          }
          const { payload, sessionId, seq } = frame.data;
          if (payload.type === "error") {
            this.nextSessionCwd = null;
            const request =
              payload.inReplyTo === undefined
                ? null
                : this.requests.get(payload.inReplyTo);
            if (payload.inReplyTo !== undefined)
              this.requests.delete(payload.inReplyTo);
            if (request?.type === "prompt") this.sentPrompt = null;
            if (
              request?.type === "resume" &&
              payload.code === "unknown_session"
            ) {
              this.sessionId = null;
              this.retrySavingSession();
              this.update({ session: null, connection: "connected" });
            }
            this.update({ error: payload.code, pending: null, deciding: [] });
            return;
          }
          if (payload.type === "agents") {
            this.requests.clear();
            if (this.sessionId) this.retrySavingSession();
            this.update({
              agents: payload.agents,
              defaultWorkingDirectory: payload.defaultWorkingDirectory ?? null,
              connection: this.sessionId ? "restoring" : "connected",
            });
            if (this.sessionId)
              this.send({
                type: "resume",
                afterSeq: this.snapshot.view.lastSeq,
              });
            return;
          }
          if (payload.type === "session_created") {
            if (payload.requestId !== this.createRequest) return;
            this.sessionId = payload.session.id;
            this.retrySavingSession();
            this.requests.clear();
            this.update({
              session: payload.session,
              view: emptyAgentView(),
              pending: null,
            });
            return;
          }
          if (sessionId !== this.sessionId) return;
          if (payload.type === "replay_complete") {
            if (this.snapshot.view.lastSeq < payload.session.lastSeq) {
              this.send({
                type: "resume",
                afterSeq: this.snapshot.view.lastSeq,
              });
              return;
            }
            this.requests.clear();
            this.update({ session: payload.session, connection: "connected" });
            if (
              !this.restoreRequested &&
              (payload.session.state === "stopped" ||
                payload.session.state === "crashed")
            ) {
              this.restoreRequested = true;
              this.send({
                type: "resume",
                afterSeq: this.snapshot.view.lastSeq,
                connect: true,
              });
            }
            return;
          }
          const event = payload.event;
          if (event.sessionId !== sessionId || event.seq !== seq) {
            this.failProtocol();
            return;
          }
          if (event.seq > this.snapshot.view.lastSeq + 1) {
            this.failProtocol();
            return;
          }
          if (event.seq <= this.snapshot.view.lastSeq) return;
          const view = applyAgentEvent(this.snapshot.view, event);
          const patch: Partial<AgentClientSnapshot> = { view };
          if (event.type === "state_changed" && this.snapshot.session) {
            patch.session = {
              ...this.snapshot.session,
              state: event.state,
              lastSeq: event.seq,
            };
            if (event.state === "crashed" || event.state === "stopped")
              patch.pending = null;
            if (event.state === "running") patch.error = null;
          }
          if (event.type === "user_message") {
            if (
              event.text === this.sentPrompt &&
              event.text === this.snapshot.draft.trim()
            )
              patch.draft = "";
            this.sentPrompt = null;
            patch.pending = null;
          }
          if (event.type === "turn_end" || event.type === "error")
            patch.pending = null;
          if (event.type === "error") patch.error = event.code ?? "turn_failed";
          if (event.type === "permission_resolved")
            patch.deciding = this.snapshot.deciding.filter(
              (id) => id !== event.requestId,
            );
          this.update(patch);
          if (
            event.type === "state_changed" &&
            event.state === "stopped" &&
            this.nextSessionCwd
          ) {
            const cwd = this.nextSessionCwd;
            this.nextSessionCwd = null;
            this.create(cwd);
          }
        } catch {
          this.failProtocol();
        }
      };
      socket.onerror = () => {
        if (generation !== this.generation) return;
        this.disconnect();
        this.update({ error: "connection" });
      };
      socket.onclose = () => {
        if (generation !== this.generation) return;
        this.disconnect();
        this.update({ error: this.snapshot.error ?? "connection" });
      };
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({
        connection: "offline",
        error:
          error instanceof AgentConnectionError ? error.code : "connection",
      });
    }
  }

  private failProtocol(): void {
    this.disconnect();
    this.update({ error: "protocol" });
  }

  private checkConsent(): boolean {
    if (this.deps.hasConsent?.() !== false) return true;
    this.disconnect();
    this.update({ error: "consent" });
    return false;
  }

  retrySavingSession = (): void => {
    const saved = this.deps.saveSession?.(this.projectId, this.sessionId);
    this.update({
      recoveryError:
        saved === false
          ? "Couldn't save the session reference in this browser. Reopening the page may not restore this conversation. Allow browser storage, then retry saving."
          : null,
    });
  };

  private send(payload: AgentClientMessage): boolean {
    if (!this.checkConsent()) return false;
    if (!this.socket || this.socket.readyState !== 1) {
      this.update({ error: "connection" });
      return false;
    }
    const frame = AgentClientFrameSchema.parse({
      sessionId:
        payload.type === "list_agents" || payload.type === "create_session"
          ? null
          : this.sessionId,
      channel: CLIENT_MESSAGE_CHANNEL[payload.type],
      seq: ++this.seq,
      payload,
    });
    try {
      this.socket.send(JSON.stringify(frame));
      this.requests.set(frame.seq, payload);
      return true;
    } catch {
      this.disconnect();
      this.update({ error: "connection" });
      return false;
    }
  }

  create(cwd: string): void {
    const state = this.snapshot.session?.state;
    if (
      this.snapshot.connection !== "connected" ||
      this.snapshot.pending ||
      this.snapshot.view.busy ||
      state === "starting"
    )
      return;
    if (state && state !== "stopped" && state !== "crashed") {
      this.nextSessionCwd = cwd;
      this.control("stop");
      return;
    }
    this.createRequest = crypto.randomUUID();
    if (
      this.send({
        type: "create_session",
        requestId: this.createRequest,
        cli: "codex",
        cwd,
      })
    ) {
      this.update({ pending: "create", error: null });
    }
  }

  prompt(text = this.snapshot.draft.trim()): boolean {
    if (
      this.snapshot.connection !== "connected" ||
      this.snapshot.session?.state !== "running" ||
      this.snapshot.view.busy ||
      this.snapshot.pending ||
      !text.trim()
    )
      return false;
    if (!this.send({ type: "prompt", text })) return false;
    this.sentPrompt = text;
    this.update({ pending: "prompt", error: null });
    return true;
  }

  reset(): void {
    this.control("stop");
    this.disconnect();
    this.sessionId = null;
    this.sentPrompt = null;
    this.retrySavingSession();
    this.update({
      session: null,
      view: emptyAgentView(),
      draft: "",
      error: null,
    });
  }

  decide(requestId: string, outcome: AgentApprovalOutcome): void {
    if (
      this.snapshot.connection !== "connected" ||
      this.snapshot.deciding.includes(requestId)
    )
      return;
    if (this.send({ type: "approval_decision", requestId, outcome }))
      this.update({
        deciding: [...this.snapshot.deciding, requestId],
        error: null,
      });
  }

  control(type: "cancel" | "stop"): void {
    if (
      this.snapshot.connection !== "connected" ||
      !this.sessionId ||
      this.snapshot.pending ||
      (type === "cancel" && !this.snapshot.view.busy)
    )
      return;
    if (this.send({ type })) this.update({ pending: type, error: null });
  }
}
