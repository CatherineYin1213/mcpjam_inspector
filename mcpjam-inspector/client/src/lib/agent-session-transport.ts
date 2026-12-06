import { z } from "zod";
import { authFetch } from "./session-token";
import {
  LOCAL_CONSENT_HEADER,
  loadStoredLocalComputerConsent,
} from "./local-computer-consent";

export class AgentConnectionError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

const recoveryKey = (projectId: string) =>
  `mcpjam-local-codex-session:${projectId}`;

export function loadAgentSessionId(projectId: string): string | null {
  try {
    // Prefer the durable reference; accept the old tab-scoped key during migration.
    const id =
      localStorage.getItem(recoveryKey(projectId)) ??
      sessionStorage.getItem(recoveryKey(projectId));
    return id && id.length <= 128 ? id : null;
  } catch {
    return null;
  }
}

/** Recovery stores only the session id; transcripts and credentials stay out. */
export function saveAgentSessionId(
  projectId: string,
  id: string | null,
): boolean {
  try {
    if (id) localStorage.setItem(recoveryKey(projectId), id);
    else localStorage.removeItem(recoveryKey(projectId));
    sessionStorage.removeItem(recoveryKey(projectId));
    return true;
  } catch {
    return false;
  }
}

export async function mintAgentSessionNonce(
  projectId: string,
): Promise<string> {
  const consent = loadStoredLocalComputerConsent();
  if (!consent) throw new AgentConnectionError("consent");
  const response = await authFetch("/api/mcp/agent-sessions/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [LOCAL_CONSENT_HEADER]: consent.token,
    },
    body: JSON.stringify({ projectId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AgentConnectionError(String(response.status));
  const parsed = z
    .object({ nonce: z.string().min(16) })
    .safeParse(await response.json());
  if (!parsed.success) throw new AgentConnectionError("protocol");
  return parsed.data.nonce;
}

export function openAgentSessionSocket(nonce: string): WebSocket {
  const url = new URL("/api/web/agent-sessions", window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(url.toString(), [nonce]);
}

export function agentSessionErrorMessage(code: string): string {
  switch (code) {
    case "401":
    case "unauthorized":
      return "Couldn't authorize Codex. Sign in to MCPJam, then reconnect.";
    case "403":
      return "Couldn't authorize this machine. Check your project membership and renew local computer permission.";
    case "consent":
      return "Couldn't connect to Codex. Allow local computer access first.";
    case "404":
    case "unavailable":
      return "Couldn't open local agent sessions. Enable them on your local Inspector server, then reconnect.";
    case "agent_unavailable":
      return "Couldn't find the Codex adapter. Install codex-acp on this machine, then reconnect.";
    case "invalid_cwd":
      return "Couldn't open that folder. Enter an existing absolute folder path and try again.";
    case "start_failed":
      return "Couldn't start Codex. Check its local installation and login, then reconnect.";
    case "resume_unavailable":
      return "This older session has no saved Codex session ID. Its history is kept; start a new session in settings.";
    case "unknown_session":
      return "Couldn't restore this session. Start a new session to continue.";
    case "turn_in_progress":
      return "Codex is still working. Wait for it to finish or cancel the response.";
    case "session_not_running":
      return "Couldn't send to this session. Wait for Codex to start, or reconnect if it is disconnected.";
    case "too_many_sessions":
      return "Couldn't start another session. Stop an existing local agent session and try again.";
    case "unknown_approval":
      return "Couldn't apply that permission choice. Reconnect to refresh the pending requests.";
    case "turn_failed":
      return "Couldn't finish the response. Check Codex's local login and try again.";
    case "protocol":
      return "Couldn't read the session stream. Reconnect to reload its events.";
    default:
      return "Couldn't connect to Codex. Check that your local Inspector is running, then reconnect.";
  }
}
