/**
 * When a local agent session ended only because the Inspector restarted, its
 * pane restores it without a click. Up to three tries per connection, and
 * never for a session the user stopped or one that failed for a reason a
 * retry cannot fix.
 */
import type {
  AgentInitialConfig,
  AgentMcpServer,
} from "@/shared/agent-session-protocol";
import {
  endedByInspectorRestart,
  isTerminalAgentSessionState,
  type AgentSessionState,
  type AgentTraceEvent,
} from "@/shared/agent-session-trace";
import type { AgentSessionView } from "./agent-session-view";

export const MAX_AUTO_RECONNECT_ATTEMPTS = 3;

/** Start failures that will fail the same way on every try. */
const NO_RETRY_ERROR_CODES = new Set(["agent_unavailable", "config_failed"]);

export interface SessionEnding {
  seq: number;
  state: AgentSessionState;
  reason?: string;
  /** Code of the error recorded with this ending, if any. */
  errorCode?: string;
}

/** The session's latest state change, when it left the session ended. */
export function latestSessionEnding(
  events: readonly AgentTraceEvent[],
): SessionEnding | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type !== "state_changed") continue;
    if (!isTerminalAgentSessionState(event.state)) return null;
    let errorCode: string | undefined;
    for (let before = index - 1; before >= 0; before -= 1) {
      const earlier = events[before];
      if (!earlier || earlier.type === "state_changed") break;
      if (earlier.type === "error") {
        errorCode = earlier.code;
        break;
      }
    }
    return { seq: event.seq, state: event.state, reason: event.reason, errorCode };
  }
  return null;
}

export interface AutoReconnectProgress {
  /** Tries made since the session last ran or the socket last opened. */
  attempts: number;
  /** `seq` of the ending the last try answered. */
  answeredSeq: number;
}

export function shouldAutoReconnect(
  ending: SessionEnding | null,
  progress: AutoReconnectProgress,
): boolean {
  if (!ending || progress.attempts >= MAX_AUTO_RECONNECT_ATTEMPTS) {
    return false;
  }
  if (progress.attempts === 0) return endedByInspectorRestart(ending.reason);
  // A later try answers only a new failure of the previous one. A refused
  // restore records nothing, so it stops here and its error stays on screen.
  return (
    ending.seq > progress.answeredSeq &&
    ending.state === "crashed" &&
    !NO_RETRY_ERROR_CODES.has(ending.errorCode ?? "")
  );
}

export interface RestoreOptions {
  mcpServers?: readonly AgentMcpServer[];
  config?: readonly AgentInitialConfig[];
}

/**
 * Tries per session, for the sessions a pane asked to keep alive. Each try
 * is made right when the previous outcome arrives (the replay that shows the
 * session ended, or the crash of the last try), never on a timer.
 */
export class AutoReconnector {
  private readonly progress = new Map<string, AutoReconnectProgress>();
  private readonly restoreOptions = new Map<string, () => RestoreOptions>();

  /** Keep `sessionId` alive with the options the getter reads at try time. */
  register(sessionId: string, getOptions: () => RestoreOptions): () => void {
    this.restoreOptions.set(sessionId, getOptions);
    return () => {
      if (this.restoreOptions.get(sessionId) === getOptions) {
        this.restoreOptions.delete(sessionId);
      }
    };
  }

  /** A new socket gets a full set of tries for every session. */
  resetAll(): void {
    this.progress.clear();
  }

  /** The options to restore `sessionId` with now, or null to leave it be. */
  next(sessionId: string, view: AgentSessionView): RestoreOptions | null {
    const getOptions = this.restoreOptions.get(sessionId);
    if (!getOptions) return null;
    if (view.state === "running") {
      this.progress.delete(sessionId);
      return null;
    }
    const progress = this.progress.get(sessionId) ?? {
      attempts: 0,
      answeredSeq: 0,
    };
    const ending = latestSessionEnding(view.events);
    if (!ending || !shouldAutoReconnect(ending, progress)) return null;
    this.progress.set(sessionId, {
      attempts: progress.attempts + 1,
      answeredSeq: ending.seq,
    });
    return getOptions();
  }
}
