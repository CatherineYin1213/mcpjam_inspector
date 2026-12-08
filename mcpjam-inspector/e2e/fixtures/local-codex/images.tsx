import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@mcpjam/design-system/tooltip";
import { AgentTraceEventSchema } from "../../../shared/agent-session-trace";
import {
  applyAgentTraceEvent,
  emptyAgentSessionView,
} from "../../../client/src/lib/agent-sessions/agent-session-view";
import { CODEX_AGENT } from "../../../client/src/lib/agent-sessions/local-agents";
import { LocalAgentTranscript } from "../../../client/src/components/playground/local-agent-transcript";
import "./styles.css";

const events = AgentTraceEventSchema.array().parse(
  JSON.parse(sessionStorage.getItem("image-test-events") ?? "[]"),
);
const view = events.reduce(
  applyAgentTraceEvent,
  emptyAgentSessionView("image-fixture"),
);
createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="h-dvh overflow-auto p-4">
      <LocalAgentTranscript
        agent={CODEX_AGENT}
        items={view.items}
        onDecide={() => {}}
      />
    </main>
  </TooltipProvider>,
);
