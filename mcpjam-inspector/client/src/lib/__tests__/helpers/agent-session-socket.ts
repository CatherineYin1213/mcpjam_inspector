import {
  AgentClientFrameSchema,
  controlFrame,
  eventFrame,
  type AgentServerFrame,
  type AgentSessionSummary,
} from "@/shared/agent-session-protocol";
import type { AgentTraceEventBody } from "@/shared/agent-session-trace";
import type { AgentSocket } from "../../agent-session-client";

export const session: AgentSessionSummary = {
  id: "s1",
  cli: "codex",
  cwd: "/work",
  state: "starting",
  createdAt: 1,
  updatedAt: 1,
  lastSeq: 0,
};

export class FakeAgentSocket implements AgentSocket {
  readyState = 0;
  onopen: AgentSocket["onopen"] = null;
  onmessage: AgentSocket["onmessage"] = null;
  onerror: AgentSocket["onerror"] = null;
  onclose: AgentSocket["onclose"] = null;
  frames: ReturnType<typeof AgentClientFrameSchema.parse>[] = [];
  send(data: string) {
    this.frames.push(AgentClientFrameSchema.parse(JSON.parse(data)));
  }
  close() {
    this.readyState = 3;
  }
  open(defaultWorkingDirectory?: string) {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
    this.receive(
      controlFrame(null, {
        type: "agents",
        defaultWorkingDirectory,
        agents: [
          {
            id: "codex",
            displayName: "Codex",
            installed: true,
            installHint: "install adapter",
          },
        ],
      }),
    );
  }
  receive(frame: AgentServerFrame) {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(frame) }),
    );
  }
  event(seq: number, body: AgentTraceEventBody) {
    this.receive(eventFrame({ sessionId: "s1", seq, at: seq, ...body }));
  }
  created() {
    const request = [...this.frames]
      .reverse()
      .find((frame) => frame.payload.type === "create_session")?.payload;
    if (request?.type !== "create_session")
      throw new Error("Expected create request");
    this.receive(
      controlFrame("s1", {
        type: "session_created",
        requestId: request.requestId,
        session,
      }),
    );
    this.event(1, { type: "state_changed", state: "running" });
  }
}
