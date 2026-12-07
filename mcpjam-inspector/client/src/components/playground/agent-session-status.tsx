import type { AgentClientSnapshot } from "@/lib/agent-session-client";
import { cn } from "@/lib/utils";

export function agentSessionStatusLabel(state: AgentClientSnapshot): string {
  if (state.connection === "offline") return "Disconnected";
  if (state.connection === "connecting") return "Connecting";
  if (state.connection === "restoring") return "Restoring";
  if (state.pending === "stop") return "Disconnecting";
  if (state.pending === "create" || state.session?.state === "starting")
    return "Starting";
  if (state.session?.state === "crashed" || state.session?.state === "stopped")
    return "Disconnected";
  if (
    state.view.approvals.length ||
    state.session?.state === "awaiting_approval"
  )
    return "Needs approval";
  if (state.pending === "cancel") return "Stopping response";
  if (state.view.busy || state.pending === "prompt") return "Working";
  return "Connected";
}

export function AgentSessionStatus({ state }: { state: AgentClientSnapshot }) {
  const label = agentSessionStatusLabel(state);
  const unavailable = label === "Disconnected";
  const running = label === "Connected" || label === "Working";
  return (
    <span
      role="status"
      className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          unavailable
            ? "bg-destructive"
            : running
              ? "bg-success"
              : "bg-warning",
        )}
      />
      {label}
    </span>
  );
}
