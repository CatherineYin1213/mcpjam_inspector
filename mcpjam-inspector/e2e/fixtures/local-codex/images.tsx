import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@mcpjam/design-system/tooltip";
import { AgentTraceEventSchema } from "../../../shared/agent-session-trace";
import {
  applyAgentEvent,
  emptyAgentView,
} from "../../../client/src/lib/agent-session-view";
import { AgentSessionTranscript } from "../../../client/src/components/playground/agent-session-transcript";
import "./styles.css";

const events = AgentTraceEventSchema.array().parse(
  JSON.parse(sessionStorage.getItem("image-test-events") ?? "[]"),
);
const view = events.reduce(applyAgentEvent, emptyAgentView());
createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="h-dvh overflow-auto">
      <AgentSessionTranscript agentName="Codex" items={view.items} />
    </main>
  </TooltipProvider>,
);
