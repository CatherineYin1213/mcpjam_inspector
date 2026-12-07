import { Button } from "@mcpjam/design-system/button";
import type {
  AgentSessionClient,
  AgentClientSnapshot,
} from "@/lib/agent-session-client";

export function AgentSessionPermissions({
  agentName,
  client,
  state,
}: {
  agentName: string;
  client: AgentSessionClient;
  state: AgentClientSnapshot;
}) {
  if (state.view.approvals.length === 0) return null;
  const connected = state.connection === "connected";
  return (
    <div
      className="max-h-64 space-y-3 overflow-auto border-t border-border p-4"
      aria-label="Pending permissions"
    >
      {state.view.approvals.map((approval) => (
        <div key={approval.requestId} className="space-y-2">
          <p
            className="break-words text-sm font-medium ph-no-capture"
            data-private
          >
            {approval.title ?? `${agentName} is requesting permission`}
          </p>
          <div className="flex flex-wrap gap-2">
            {approval.options.map((option) => (
              <Button
                key={option.optionId}
                size="sm"
                variant="outline"
                disabled={
                  !connected || state.deciding.includes(approval.requestId)
                }
                onClick={() =>
                  client.decide(approval.requestId, {
                    outcome: "selected",
                    optionId: option.optionId,
                  })
                }
              >
                {option.name}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={
                !connected || state.deciding.includes(approval.requestId)
              }
              onClick={() =>
                client.decide(approval.requestId, { outcome: "cancelled" })
              }
            >
              Dismiss request
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
