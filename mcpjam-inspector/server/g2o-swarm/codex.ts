import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { z } from "zod/v4";
import { CODEX_APPSERVER_HOST_TOOLS_MCP_SOURCE } from "../utils/harness/codex-appserver/bootstrap/generated/codex-appserver-bridge.bundled.js";
import {
  AppServerExitedError,
  spawnAppServerClient,
  type AppServerClient,
} from "../utils/harness/codex-appserver/bridge/app-server-client.js";
import { startHostToolRelay } from "../utils/harness/codex-appserver/bridge/host-tool-relay.js";
import { waitForMcpStartup } from "../utils/harness/codex-appserver/bridge/native-mcp-ready.js";
import { createStreamTranslator } from "../utils/harness/codex-appserver/bridge/stream-translator.js";
import { openConfiguredThread } from "../utils/harness/codex-appserver/bridge/thread-configuration.js";
import { RELAY_MCP_SERVER_NAME } from "../utils/harness/codex-appserver/shared/tool-names.js";
import { codexTools, type CodexTools } from "./codex-tools.js";
import type { AgentTurn } from "./agent.js";

const configSchema = z.object({
  config: z.object({
    mcp_servers: z.record(z.string(), z.unknown()).optional(),
  }),
});
const usageSchema = z.object({
  inputTokens: z.object({ total: z.number().optional() }),
  outputTokens: z.object({ total: z.number().optional() }),
});
const modelPage = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
    }),
  ),
  nextCursor: z.string().nullish(),
});

export type CodexSession = {
  turn(message: string, history: ModelMessage[]): Promise<Pick<AgentTurn, "text" | "usage">>;
  close(): Promise<void>;
};

function launch(cwd: string) {
  // Let the CLI use its own sign-in. Never inherit the benchmark or judge credentials.
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "PATH",
    "HOME",
    "CODEX_HOME",
    "USERPROFILE",
    "SystemRoot",
    "TMPDIR",
    "TEMP",
    "LANG",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return spawnAppServerClient({
    command: process.env.G2O_CODEX_BIN?.trim() || "codex",
    args: [
      "app-server",
      "-c",
      'model_reasoning_effort="medium"',
      "-c",
      'web_search="disabled"',
      "--disable",
      "shell_tool",
    ],
    cwd,
    env,
  });
}

async function bounded<T>(
  client: AppServerClient,
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([
      work(),
      stopped,
      client.exited.then(() => {
        throw new Error("Codex exited. Check the local Codex CLI and sign in again.");
      }),
    ]);
  } catch (error) {
    if (error instanceof AppServerExitedError) {
      throw new Error("Could not start Codex. Install the CLI and run codex login.");
    }
    throw error;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

async function initialize(client: AppServerClient) {
  await client.request("initialize", {
    clientInfo: { name: "mcpjam-inspector", version: "1.0.0" },
  });
  client.notify("initialized", {});
}

/** Fail before preparing a shared workspace if the local account cannot run the selected model. */
export async function checkCodex(model: string, signal: AbortSignal) {
  const client = launch(tmpdir());
  try {
    await bounded(client, AbortSignal.any([signal, AbortSignal.timeout(30_000)]), async () => {
      await initialize(client);
      const { account } = await client.request<{ account: unknown }>("account/read", {});
      if (!account) throw new Error("Sign in with codex login before starting this benchmark.");
      let cursor: string | null = null;
      do {
        const page = modelPage.parse(await client.request("model/list", { cursor }));
        const selected = page.data.find((row) => row.model === model);
        if (selected) {
          if (
            selected.supportedReasoningEfforts.some((level) => level.reasoningEffort === "medium")
          )
            return;
          throw new Error(`${model} does not support medium reasoning in the local Codex CLI.`);
        }
        cursor = page.nextCursor ?? null;
      } while (cursor);
      throw new Error(
        "The local Codex CLI does not list " + model + ". Choose an available Codex model.",
      );
    });
  } finally {
    await client.kill();
  }
}

async function runTurn(client: AppServerClient, threadId: string, model: string, message: string) {
  let text = "";
  let failure: string | undefined;
  const usage = { inputTokens: 0, outputTokens: 0 };
  const stream = createStreamTranslator({
    relayServerName: RELAY_MCP_SERVER_NAME,
    emitRaw: false,
    emit(event) {
      if (event.type === "text-start" && text) text += "\n\n";
      if (event.type === "text-delta" && typeof event.delta === "string") text += event.delta;
      if (event.type === "finish") {
        const totals = usageSchema.safeParse(event.totalUsage);
        if (totals.success) {
          usage.inputTokens = totals.data.inputTokens.total ?? 0;
          usage.outputTokens = totals.data.outputTokens.total ?? 0;
        }
      }
    },
    emitWarning: () => undefined,
    emitError: (event) => {
      failure = String(event.message ?? event.error);
    },
  });
  client.onNotification((event) => {
    if (event.method === "model/rerouted") failure = "Codex rerouted the selected model.";
    stream.handleNotification(event);
  });
  await client.request("turn/start", {
    threadId,
    model,
    effort: "medium",
    input: [{ type: "text", text: message }],
    approvalPolicy: "never",
    sandboxPolicy: { type: "readOnly", networkAccess: false },
  });
  const outcome = await stream.waitForTurn();
  if (failure || outcome.status !== "completed") {
    throw new Error(failure ?? outcome.error?.message ?? "Codex did not complete the turn.");
  }
  return { text, usage };
}

/** Each persona gets its own ephemeral thread. Follow-ups reuse that thread. */
export async function openCodexSession(
  args: CodexTools & {
    model: string;
    systemPrompt: string;
    signal: AbortSignal;
  },
): Promise<CodexSession> {
  const tools = await codexTools(args);
  const cwd = await mkdtemp(join(tmpdir(), "g2o-codex-"));
  let client: AppServerClient | undefined;
  let relay: Awaited<ReturnType<typeof startHostToolRelay>> | undefined;
  const close = async () => {
    try {
      await Promise.all([client?.kill(), relay?.close(), tools.end()]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  try {
    const entry = join(cwd, "host-tools.mjs");
    await writeFile(entry, CODEX_APPSERVER_HOST_TOOLS_MCP_SOURCE, {
      mode: 0o600,
    });
    const bridge = await startHostToolRelay(tools);
    relay = bridge;
    const runtime = launch(cwd);
    client = runtime;
    const signal = AbortSignal.any([args.signal, AbortSignal.timeout(45_000)]);
    const threadId = await bounded(runtime, signal, async () => {
      await initialize(runtime);
      // Codex merges MCP configuration by name. Exclude the user's other servers.
      const { config } = configSchema.parse(await runtime.request("config/read", { cwd }));
      const existing = Object.keys(config.mcp_servers ?? {});
      if (existing.includes(RELAY_MCP_SERVER_NAME)) {
        throw new Error(
          "The local Codex configuration already defines the mcpjam relay. Use a separate Codex profile.",
        );
      }
      const result = await openConfiguredThread(
        runtime,
        {
          cwd,
          model: args.model,
          approvalPolicy: "never",
          sandbox: "read-only",
          ephemeral: true,
          developerInstructions:
            args.systemPrompt + " Use only the benchmark MCP tools for this task.",
          config: {
            features: { shell_tool: false, apps: false, multi_agent: false },
            web_search: "disabled",
            mcp_servers: {
              ...Object.fromEntries(existing.map((name) => [name, { enabled: false }])),
              [RELAY_MCP_SERVER_NAME]: {
                command: process.execPath,
                args: [entry],
                required: true,
                default_tools_approval_mode: "approve",
                env: {
                  MCPJAM_HOST_TOOL_RELAY_URL: bridge.url,
                  MCPJAM_HOST_TOOL_RELAY_CREDENTIAL: bridge.credential,
                },
              },
            },
          },
        },
        undefined,
        false,
      );
      if (result.model !== args.model) throw new Error("Codex did not select the requested model.");
      await waitForMcpStartup({
        runtime,
        threadId: result.thread.id,
        serverNames: [],
        signal,
      });
      return result.thread.id;
    });
    return {
      async turn(message, history) {
        const deadline = AbortSignal.any([args.signal, AbortSignal.timeout(180_000)]);
        tools.begin(deadline, history);
        try {
          return await bounded(runtime, deadline, () =>
            runTurn(runtime, threadId, args.model, message),
          );
        } finally {
          await tools.end();
        }
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
