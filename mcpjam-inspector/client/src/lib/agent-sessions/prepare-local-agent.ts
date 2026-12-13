import type { AgentMcpServer } from "@/shared/agent-session-protocol";
import type {
  AgentSessionsSnapshot,
  AgentSessionsStore,
} from "./agent-sessions-store";
import {
  defaultWorkingDirectoryForLocalAgent,
  startConfigFor,
  type LocalAgentDescriptor,
} from "./local-agents";
import {
  AgentSessionRequestError,
  mintAgentSessionNonce,
} from "./agent-session-socket";

export function waitForAgentSnapshot(
  store: AgentSessionsStore,
  check: (snapshot: AgentSessionsSnapshot) => boolean,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    const finish = (error?: Error) => {
      unsubscribe();
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () =>
      finish(
        new Error(
          "Connection or session startup timed out. Try sending again.",
        ),
      );
    const inspect = () => {
      const snapshot = store.getSnapshot();
      if (snapshot.status.kind === "closed")
        finish(snapshot.status.code
          ? new AgentSessionRequestError(
              snapshot.status.code,
              snapshot.status.message,
            )
          : new Error(snapshot.status.message));
      else {
        try {
          if (check(snapshot)) finish();
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      }
    };
    unsubscribe = store.subscribe(inspect);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else inspect();
  });
}

function withinStartupBudget<T>(
  operation: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      reject(new Error("Session startup timed out. Try sending again."));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    operation.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

export async function prepareLocalAgent(args: {
  agent: LocalAgentDescriptor;
  projectId: string;
  consentToken: string | null;
  store: AgentSessionsStore;
  sessionId: string | null;
  choices: Readonly<Record<string, string>>;
  mcpServers: readonly AgentMcpServer[];
  isCurrent: () => boolean;
  onSession: (id: string) => void;
}): Promise<void> {
  const { agent, store, consentToken } = args;
  if (!consentToken)
    throw new Error(
      `Allow local computer access in the ${agent.label} pane, then send again.`,
    );
  const signal = AbortSignal.timeout(60_000);
  store.connect(() =>
    mintAgentSessionNonce({ projectId: args.projectId, consentToken }),
  );
  await waitForAgentSnapshot(
    store,
    (snapshot) => snapshot.status.kind === "open",
    signal,
  );
  store.refreshAgents();
  await waitForAgentSnapshot(
    store,
    (snapshot) => snapshot.agents !== null,
    signal,
  );
  if (!args.isCurrent())
    throw new Error(
      "The selected clients or conversation changed. Send again.",
    );
  const snapshot = store.getSnapshot();
  const installed = snapshot.agents?.find((entry) => entry.id === agent.cli);
  if (!installed?.installed)
    throw new Error(
      `${agent.label} isn't installed. ${installed?.installHint ?? "Install its CLI and ACP adapter"}. Visit ${agent.installUrl}.`,
    );
  const existing = args.sessionId ? snapshot.sessions[args.sessionId] : null;
  let sessionId = args.sessionId;
  const state = existing?.view.state ?? existing?.summary?.state;
  if (state === "awaiting_approval")
    throw new Error(
      `Answer the approval in the ${agent.label} pane, then send again.`,
    );
  if (existing?.view.turnActive)
    throw new Error(
      `${agent.label} is still responding. Wait for it to finish.`,
    );
  let previousEndingSeq: number | null = null;
  if (!sessionId || !existing) {
    const cwd = defaultWorkingDirectoryForLocalAgent(
      snapshot.defaultWorkingDirectory,
      agent.cli,
    );
    if (!cwd)
      throw new Error(
        `Choose a working folder in the ${agent.label} pane, then send again.`,
      );
    const created = await withinStartupBudget(
      store.createSession(
        agent.cli,
        cwd,
        [...args.mcpServers],
        startConfigFor(agent, args.choices),
      ),
      signal,
    );
    sessionId = created.id;
    args.onSession(sessionId);
  } else if (state === "stopped" || state === "crashed") {
    previousEndingSeq = existing.view.lastSeq;
    store.reconnect(sessionId, {
      mcpServers: args.mcpServers,
      config: startConfigFor(agent, args.choices),
    });
  }
  const id = sessionId;
  await waitForAgentSnapshot(
    store,
    (next) => {
      const entry = next.sessions[id];
      if (entry?.view.state === "awaiting_approval")
        throw new Error(
          `Answer the approval in the ${agent.label} pane, then send again.`,
        );
      if (entry?.view.state === "crashed" || entry?.view.state === "stopped") {
        if (entry.view.lastSeq === previousEndingSeq) return false;
        const error = [...entry.view.items]
          .reverse()
          .find((item) => item.kind === "error");
        throw new Error(
          error?.kind === "error"
            ? error.message
            : `${agent.label}'s session ended before it was ready.`,
        );
      }
      return entry?.view.state === "running" && !entry.view.turnActive;
    },
    signal,
  );
}

export function localAgentStartError(
  agent: LocalAgentDescriptor,
  error: unknown,
): string {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /auth(?:entication)? required|not (?:logged|signed) in|unauthenticated|login required|please (?:log|sign) in/i.test(
      message,
    )
  ) {
    return `${agent.label} needs you to sign in. Run ${agent.loginCommand} in a terminal, then send again. Your message wasn't sent to this client. ${message}`;
  }
  return `Couldn't start ${agent.label}. ${message}`;
}
