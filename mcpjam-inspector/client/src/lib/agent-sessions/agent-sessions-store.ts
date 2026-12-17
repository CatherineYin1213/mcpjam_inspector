/**
 * One project's local coding-agent sessions, as an external store the Agents
 * panel reads with `useSyncExternalStore`.
 *
 * The store owns the project's socket and folds every frame into a snapshot:
 * connection status, the installed agent CLIs, and a view per session. It
 * lives at module scope, keyed by project, so closing the rail or switching
 * tabs does not drop a running agent's stream. The session the user last had
 * open is remembered in localStorage and resumed (replayed from `seq` 0) on
 * the next connect.
 */
import type {
  AgentAvailability,
  AgentCliId,
  AgentInitialConfig,
  AgentMcpServer,
  AgentServerFrame,
  AgentSessionSummary,
} from "@/shared/agent-session-protocol";
import type { AgentApprovalOutcome } from "@/shared/agent-session-trace";
import {
  AgentSessionSocket,
  type AgentSessionSocketOptions,
  type AgentSocketStatus,
} from "./agent-session-socket";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
  type AgentSessionView,
} from "./agent-session-view";
import { AutoReconnector, type RestoreOptions } from "./auto-reconnect";

export interface AgentSessionEntry {
  summary: AgentSessionSummary | null;
  view: AgentSessionView;
}

export interface AgentSessionsSnapshot {
  status: AgentSocketStatus;
  agents: AgentAvailability[] | null;
  defaultWorkingDirectory: string | null;
  sessions: Readonly<Record<string, AgentSessionEntry>>;
  activeSessionId: string | null;
  /** The last request the server refused, for the panel to show inline. */
  notice: string | null;
}

const ACTIVE_KEY_PREFIX = "mcpjam-agent-session-active-v1:";

function loadActive(projectId: string): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY_PREFIX + projectId);
  } catch (error) {
    // Storage disabled: the session is not resumed after a reload.
    console.debug("[agent-sessions] could not read the active session", error);
    return null;
  }
}

function saveActive(projectId: string, sessionId: string | null): void {
  try {
    if (sessionId)
      localStorage.setItem(ACTIVE_KEY_PREFIX + projectId, sessionId);
    else localStorage.removeItem(ACTIVE_KEY_PREFIX + projectId);
  } catch (error) {
    // Storage disabled or full: only resume-after-reload is lost.
    console.debug("[agent-sessions] could not save the active session", error);
  }
}

type SocketFactory = (options: AgentSessionSocketOptions) => AgentSessionSocket;

export class AgentSessionsStore {
  private snapshot: AgentSessionsSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly watchedSessions = new Map<string, number>();
  private socket: AgentSessionSocket | null = null;
  private readonly resumeGrants = new Set<() => Promise<string>>();
  private interrupted = false;
  private readonly autoReconnector = new AutoReconnector();
  /** Sessions whose replay finished on the current socket. */
  private readonly replayed = new Set<string>();
  private mintNonce: () => Promise<string> = () =>
    Promise.reject(new Error("Agent sessions aren't connected."));

  constructor(
    private readonly projectId: string,
    private readonly createSocket: SocketFactory = (options) =>
      new AgentSessionSocket(options),
  ) {
    this.snapshot = {
      status: { kind: "idle" },
      agents: null,
      defaultWorkingDirectory: null,
      sessions: {},
      activeSessionId: loadActive(projectId),
      notice: null,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Subscribe to store updates while ensuring `sessionId` is followed as soon
   * as the shared project socket is open (even when another pane opened it).
   * A consented pane may supply a nonce minter to connect on subscription,
   * and restore options to bring the session back after an Inspector restart.
   */
  subscribeSession(
    sessionId: string | null,
    listener: () => void,
    mintNonce?: () => Promise<string>,
    getRestoreOptions?: () => RestoreOptions,
  ): () => void {
    this.listeners.add(listener);
    const unregister =
      sessionId && getRestoreOptions
        ? this.autoReconnector.register(sessionId, getRestoreOptions)
        : null;
    if (sessionId) {
      this.watchedSessions.set(
        sessionId,
        (this.watchedSessions.get(sessionId) ?? 0) + 1,
      );
      if (this.socket && !this.socket.isFollowing(sessionId)) {
        const afterSeq = this.snapshot.sessions[sessionId]?.view.lastSeq ?? 0;
        this.socket.follow(sessionId, afterSeq);
      }
    }
    // Each mounted pane owns its grant, even when two panes share a minter.
    const grant = sessionId && mintNonce ? () => mintNonce() : null;
    if (grant) {
      this.resumeGrants.add(grant);
      window.addEventListener("offline", this.markOffline);
      window.addEventListener("online", this.resumeOnline);
    }
    if (mintNonce) this.connect(mintNonce);
    // A pane that mounts after the replay finished still gets its tries.
    if (unregister && sessionId && this.replayed.has(sessionId)) {
      this.autoReconnect(sessionId);
    }
    return () => {
      this.listeners.delete(listener);
      unregister?.();
      if (grant && this.resumeGrants.delete(grant) && !this.resumeGrants.size) {
        window.removeEventListener("offline", this.markOffline);
        window.removeEventListener("online", this.resumeOnline);
      }
      if (sessionId) {
        const next = (this.watchedSessions.get(sessionId) ?? 1) - 1;
        if (next <= 0) this.watchedSessions.delete(sessionId);
        else this.watchedSessions.set(sessionId, next);
      }
    };
  }

  // The browser can deliver the close or failed fetch after coming back online.
  private readonly markOffline = () => {
    this.interrupted = true;
  };

  private readonly resumeOnline = () => {
    const { status } = this.snapshot;
    if (!this.interrupted || navigator.onLine === false) return;
    if (status.kind !== "closed" || !status.networkFailure) return;
    const grant = this.resumeGrants.values().next().value;
    if (grant) this.connect(grant);
  };

  getSnapshot = (): AgentSessionsSnapshot => this.snapshot;

  private update(patch: Partial<AgentSessionsSnapshot>, notify = true): void {
    this.snapshot = { ...this.snapshot, ...patch };
    if (!notify) return;
    for (const listener of this.listeners) listener();
  }

  private updateSession(
    sessionId: string,
    change: (entry: AgentSessionEntry) => AgentSessionEntry,
  ): void {
    const current = this.snapshot.sessions[sessionId] ?? {
      summary: null,
      view: emptyAgentSessionView(sessionId),
    };
    const next = change(current);
    // Fold every frame so a disconnect can resume at the exact sequence.
    // History can arrive before the session list. In that case replay_complete
    // or a socket close publishes progress. New sessions get a summary first.
    const catchingUp =
      next.view !== current.view &&
      !this.replayed.has(sessionId) &&
      (!next.summary || next.view.lastSeq < next.summary.lastSeq);
    this.update(
      { sessions: { ...this.snapshot.sessions, [sessionId]: next } },
      !catchingUp,
    );
  }

  /**
   * Open (or reopen) the socket. `mintNonce` is kept for later reconnects, so
   * the caller passes one that reads the current consent token.
   */
  connect(
    mintNonce: () => Promise<string>,
    sessionIdToFollow?: string | null,
  ): void {
    this.mintNonce = mintNonce;
    if (!this.socket) {
      this.socket = this.createSocket({
        mintNonce: () => this.mintNonce(),
        onFrame: (frame) => {
          if (navigator.onLine) this.interrupted = false;
          this.receive(frame);
        },
        onStatus: (status) => {
          if (status.kind === "connecting") this.interrupted = false;
          if (navigator.onLine === false) this.markOffline();
          if (status.kind === "open") this.autoReconnector.resetAll();
          else this.replayed.clear();
          this.update({ status });
          if (status.kind === "open") this.socket?.listAgents();
          if (status.kind === "closed") this.resumeOnline();
        },
      });
      const active = this.snapshot.activeSessionId;
      if (active) this.socket.follow(active, 0);
      for (const watchedId of this.watchedSessions.keys()) {
        if (!this.socket.isFollowing(watchedId)) {
          const afterSeq =
            this.snapshot.sessions[watchedId]?.view.lastSeq ?? 0;
          this.socket.follow(watchedId, afterSeq);
        }
      }
    }
    if (sessionIdToFollow) {
      const afterSeq =
        this.snapshot.sessions[sessionIdToFollow]?.view.lastSeq ?? 0;
      this.socket.follow(sessionIdToFollow, afterSeq);
    }
    // Several agent panes may subscribe while the first nonce is still pending.
    if (this.snapshot.status.kind !== "connecting") this.socket.connect();
  }

  /** Recheck PATH before starting a client installed since the socket opened. */
  refreshAgents(): void {
    this.update({ agents: null });
    this.run((socket) => socket.listAgents());
  }

  private receive(frame: AgentServerFrame): void {
    const { payload, sessionId } = frame;
    switch (payload.type) {
      case "event":
        this.updateSession(payload.event.sessionId, (entry) => ({
          ...entry,
          view: applyAgentTraceEvent(entry.view, payload.event),
        }));
        // A live state change (not history being replayed) may end a try.
        if (
          payload.event.type === "state_changed" &&
          this.replayed.has(payload.event.sessionId)
        ) {
          this.autoReconnect(payload.event.sessionId);
        }
        return;
      case "session_created":
        this.updateSession(payload.session.id, (entry) => ({
          ...entry,
          summary: payload.session,
        }));
        return;
      case "replay_complete":
        this.updateSession(payload.session.id, (entry) => ({
          ...entry,
          summary: payload.session,
        }));
        this.replayed.add(payload.session.id);
        this.autoReconnect(payload.session.id);
        return;
      case "agents": {
        let nextSessions = this.snapshot.sessions;
        if (payload.sessions && payload.sessions.length > 0) {
          const merged: Record<string, AgentSessionEntry> = {
            ...this.snapshot.sessions,
          };
          for (const summary of payload.sessions) {
            const existing = merged[summary.id];
            merged[summary.id] = existing
              ? { ...existing, summary }
              : { summary, view: emptyAgentSessionView(summary.id) };
          }
          nextSessions = merged;
        }
        this.update({
          agents: payload.agents,
          defaultWorkingDirectory:
            payload.defaultWorkingDirectory ??
            this.snapshot.defaultWorkingDirectory,
          sessions: nextSessions,
        });
        return;
      }
      case "error":
        if (payload.code === "unknown_session" && sessionId) {
          const { [sessionId]: _gone, ...rest } = this.snapshot.sessions;
          const wasActive = this.snapshot.activeSessionId === sessionId;
          if (wasActive) saveActive(this.projectId, null);
          this.update({
            sessions: rest,
            activeSessionId: wasActive ? null : this.snapshot.activeSessionId,
          });
          return;
        }
        this.update({ notice: payload.message });
        return;
    }
  }

  /** Restore a session a pane keeps alive, when it ended by a restart. */
  private autoReconnect(sessionId: string): void {
    const entry = this.snapshot.sessions[sessionId];
    if (!entry || this.snapshot.status.kind !== "open") return;
    const options = this.autoReconnector.next(sessionId, entry.view);
    if (options) this.reconnect(sessionId, options);
  }

  private run(action: (socket: AgentSessionSocket) => void): void {
    if (!this.socket) {
      this.update({
        notice: "Agent sessions aren't connected. Connect first.",
      });
      return;
    }
    try {
      action(this.socket);
      if (this.snapshot.notice) this.update({ notice: null });
    } catch (error) {
      this.update({
        notice: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Start a session and make it the active one. Rejects with a showable message. */
  async start(
    cli: AgentCliId,
    cwd: string,
    mcpServers?: AgentMcpServer[],
  ): Promise<void> {
    const session = await this.createSession(cli, cwd, mcpServers);
    this.select(session.id);
  }

  /**
   * Create a session without overriding the right rail's active session.
   * Returns the created summary so compare panes can track their own session.
   */
  async createSession(
    cli: AgentCliId,
    cwd: string,
    mcpServers?: AgentMcpServer[],
    config?: readonly AgentInitialConfig[],
  ): Promise<AgentSessionSummary> {
    if (!this.socket)
      throw new Error("Agent sessions aren't connected. Connect first.");
    const session = await this.socket.createSession({
      cli,
      cwd,
      mcpServers,
      config,
    });
    this.updateSession(session.id, (entry) => ({ ...entry, summary: session }));
    return session;
  }

  /** Attach to an existing session (and optionally restore its native process). */
  follow(
    sessionId: string,
    options?: {
      connect?: boolean;
      mcpServers?: readonly AgentMcpServer[];
      config?: readonly AgentInitialConfig[];
    },
  ): void {
    const afterSeq = this.snapshot.sessions[sessionId]?.view.lastSeq ?? 0;
    this.run((socket) => socket.follow(sessionId, afterSeq, options));
  }

  /** Reconnect a stopped/crashed session by restoring its native ACP conversation. */
  reconnect(
    sessionId: string,
    options?: {
      mcpServers?: readonly AgentMcpServer[];
      config?: readonly AgentInitialConfig[];
    },
  ): void {
    this.follow(sessionId, { connect: true, ...options });
  }

  select(sessionId: string | null): void {
    saveActive(this.projectId, sessionId);
    this.update({ activeSessionId: sessionId, notice: null });
  }

  prompt(sessionId: string, text: string): void {
    this.run((socket) => socket.prompt(sessionId, text));
  }

  decide(
    sessionId: string,
    requestId: string,
    outcome: AgentApprovalOutcome,
  ): void {
    this.run((socket) => socket.decideApproval(sessionId, requestId, outcome));
  }

  cancel(sessionId: string): void {
    this.run((socket) => socket.cancel(sessionId));
  }

  setConfigOption(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): void {
    this.run((socket) => socket.setConfigOption(sessionId, configId, value));
  }

  stop(sessionId: string): void {
    this.run((socket) => socket.stop(sessionId));
  }

  disconnect(): void {
    this.socket?.dispose();
    this.socket = null;
    this.update({ status: { kind: "idle" }, notice: null });
  }

  dismissNotice(): void {
    this.update({ notice: null });
  }
}

const stores = new Map<string, AgentSessionsStore>();

/** The project's store, created on first use and kept for the page's life. */
export function getAgentSessionsStore(projectId: string): AgentSessionsStore {
  let store = stores.get(projectId);
  if (!store) {
    store = new AgentSessionsStore(projectId);
    stores.set(projectId, store);
  }
  return store;
}
