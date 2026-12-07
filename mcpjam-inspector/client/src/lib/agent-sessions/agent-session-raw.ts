/**
 * Raw JSON document rendered in the Playground's Raw tab for a local ACP
 * agent session (such as GitHub Copilot).
 */
import type { AgentSessionSummary } from "@/shared/agent-session-protocol";
import type { AgentSessionView } from "./agent-session-view";

export interface AgentSessionRawDocument {
  session: AgentSessionSummary | null;
  title: string | null;
  state: AgentSessionView["state"];
  activity: AgentSessionView["activity"];
  usage: AgentSessionView["usage"];
  lastTurnUsage: AgentSessionView["lastTurnUsage"];
  configOptions: AgentSessionView["configOptions"];
  availableCommands: AgentSessionView["availableCommands"];
  plan: AgentSessionView["plan"];
  events: AgentSessionView["events"];
}

export function buildAgentSessionRawDocument(
  summary: AgentSessionSummary | null,
  view: AgentSessionView | null,
): AgentSessionRawDocument {
  return {
    session: summary,
    title: view?.title ?? null,
    state: view?.state ?? summary?.state ?? null,
    activity: view?.activity ?? null,
    usage: view?.usage ?? null,
    lastTurnUsage: view?.lastTurnUsage ?? null,
    configOptions: view?.configOptions ?? [],
    availableCommands: view?.availableCommands ?? [],
    plan: view?.plan ?? null,
    events: view?.events ?? [],
  };
}
