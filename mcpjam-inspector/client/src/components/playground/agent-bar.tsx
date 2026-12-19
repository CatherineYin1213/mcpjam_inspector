import type { ReactNode } from "react";
import { Toggle } from "@mcpjam/design-system/toggle";
import { cn } from "@mcpjam/design-system/cn";
import type { LocalAgentCompareLaneStatus } from "@/lib/agent-sessions/local-agents";

/** One local agent in the bar. */
export interface AgentBarEntry {
  /** The agent's lane id, e.g. `local:codex`. */
  id: string;
  label: string;
  logoSrc: string | null;
  /** On: the agent has a card in this conversation. */
  on: boolean;
  status: LocalAgentCompareLaneStatus;
  /** Gives an agent that is off a card. */
  onTurnOn: () => void;
  /** Shows this agent; absent when clicking an agent that is on does nothing. */
  onPick?: () => void;
  /** The agent shown right now, when only one is. */
  current?: boolean;
}

const CAP_REACHED = "Up to 3 agents at once. Close one with ✕ on its card first.";

/** What clicking an agent that is on does, for its tooltip. */
function onTitle(agent: AgentBarEntry): string {
  return agent.onPick
    ? `Show ${agent.label}`
    : `To turn ${agent.label} off, close its card with ✕`;
}

const statusDot: Record<LocalAgentCompareLaneStatus | "off", string> = {
  off: "border border-muted-foreground bg-transparent",
  idle: "bg-success",
  ready: "bg-success",
  running: "bg-pending motion-safe:animate-pulse",
  error: "bg-destructive",
  cancelled: "bg-warning",
};

/**
 * The Playground's agents, as chips in the header. A chip that is on is in
 * this conversation. Clicking one that is off turns it on; clicking one that
 * is on picks it, where the bar picks. A chip never turns an agent off: its
 * card's ✕ does.
 */
export function AgentBar({
  agents,
  max,
  addAgent,
}: {
  agents: readonly AgentBarEntry[];
  /** How many agents may be on at once. */
  max: number;
  /** Opens the list of every local agent, installed or not. */
  addAgent: ReactNode;
}) {
  const onCount = agents.filter((agent) => agent.on).length;
  return (
    <div
      role="group"
      aria-label="Agents in this conversation"
      data-slot="agent-bar"
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {agents.map((agent) => {
        const capped = !agent.on && onCount >= max;
        const status = agent.on ? agent.status : "off";
        return (
          <Toggle
            key={agent.id}
            data-slot="agent-chip"
            variant="outline"
            size="sm"
            pressed={agent.on}
            onPressedChange={() => (agent.on ? agent.onPick?.() : agent.onTurnOn())}
            aria-current={agent.current ? "true" : undefined}
            data-current={agent.current ? "true" : undefined}
            disabled={capped}
            title={capped ? CAP_REACHED : agent.on ? onTitle(agent) : undefined}
            className={cn(
              "h-8 gap-1.5 px-2.5 text-xs font-semibold shadow-none",
              "data-[state=on]:border-primary data-[state=off]:bg-card data-[state=off]:text-muted-foreground",
              "hover:bg-chrome-hover disabled:pointer-events-auto disabled:cursor-not-allowed",
              // The agent shown in Focus: filled, apart from the others that are on.
              agent.current &&
                "data-[state=on]:bg-primary data-[state=on]:text-primary-foreground hover:bg-primary",
            )}
          >
            <span
              aria-hidden
              data-status={status}
              className={cn("size-1.5 shrink-0 rounded-full", statusDot[status])}
            />
            {agent.logoSrc ? (
              <img
                src={agent.logoSrc}
                alt=""
                className={cn(
                  "size-4 object-contain",
                  !agent.on && "opacity-50",
                  // A light tile keeps a logo drawn in the brand orange visible on the fill.
                  agent.current && "rounded-sm bg-card p-px",
                )}
              />
            ) : null}
            {agent.label}
          </Toggle>
        );
      })}
      {addAgent}
    </div>
  );
}
