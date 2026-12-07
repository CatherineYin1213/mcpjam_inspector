import { useSyncExternalStore } from "react";
import type { AgentSessionClient } from "@/lib/agent-session-client";
import { AgentSessionTranscript } from "./agent-session-transcript";
import { AgentSessionStatus } from "./agent-session-status";

/** The local agent owns its tool configuration; the rail shows observed calls. */
export function CodexToolsPane({ client }: { client: AgentSessionClient }) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const tools = state.view.items.filter((item) => item.type === "tool");
  return (
    <section aria-label="Codex tools" className="h-full overflow-auto">
      <div className="space-y-3 border-b border-border p-3 text-sm">
        <h3 className="font-medium">Codex · This machine</h3>
        <AgentSessionStatus state={state} />
        {state.session && (
          <p
            className="break-all text-xs text-muted-foreground ph-no-capture"
            data-private
          >
            {state.session.cwd}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Codex uses its local tool and MCP server configuration. Servers
          selected for other Playground clients do not configure this session.
        </p>
      </div>
      <h4 className="px-3 pt-3 text-sm font-medium">Tool activity</h4>
      {tools.length ? (
        <AgentSessionTranscript agentName="Codex" items={tools} />
      ) : (
        <p className="p-3 text-sm text-muted-foreground">
          Tool calls will appear here when Codex uses a tool. Send a message in
          the shared input to give it a task.
        </p>
      )}
    </section>
  );
}
