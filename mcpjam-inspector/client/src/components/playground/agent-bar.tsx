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
  /** On: the agent has a column and gets every message. */
  on: boolean;
  status: LocalAgentCompareLaneStatus;
  onToggle: (on: boolean) => void;
}

const CAP_REACHED = "Up to 3 agents at once. Turn one off first.";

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
 * this conversation: it has a column and the next message goes to it.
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
            onPressedChange={agent.onToggle}
            disabled={capped}
            title={capped ? CAP_REACHED : undefined}
            className={cn(
              "h-8 gap-1.5 px-2.5 text-xs font-semibold shadow-none",
              "data-[state=on]:border-primary data-[state=off]:bg-card data-[state=off]:text-muted-foreground",
              "hover:bg-chrome-hover disabled:pointer-events-auto disabled:cursor-not-allowed",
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
                className={cn("size-4 object-contain", !agent.on && "opacity-50")}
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
