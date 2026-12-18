import { randomUUID } from "node:crypto";
import { asSchema, type ModelMessage, type ToolSet } from "ai";
import { buildHostToolCatalog } from "../utils/harness/codex-appserver/bridge/host-tool-catalog.js";
import type { HostToolInvocation } from "../utils/harness/codex-appserver/bridge/host-tool-relay.js";
import { isErrorOutput, preview } from "./agent.js";
import { redactConnectionPasswords, toolResultValue } from "./mcp-util.js";
import type { SuiteSession } from "./suite.js";
import type { ToolCallRecord } from "./types.js";

export type CodexTools = {
  tools: ToolSet;
  writtenKeys: SuiteSession["writtenKeys"];
  calls: ToolCallRecord[];
  maxSteps: number;
  /** Stored result length. Carbon keeps a longer preview for later verification. */
  previewLimit?: number;
};

/** Only publish the selected suite's tools. Keep the server's actual results for grading. */
export async function codexTools({ tools, writtenKeys, calls, maxSteps, previewLimit }: CodexTools) {
  const catalog = buildHostToolCatalog(
    await Promise.all(
      Object.entries(tools).map(async ([name, tool]) => ({
        name,
        description:
          typeof tool.description === "function"
            ? tool.description({ context: {} })
            : tool.description,
        inputSchema: await asSchema(tool.inputSchema).jsonSchema,
      })),
    ),
  );
  if (!catalog.descriptors.length) throw new Error("The benchmark server returned no tools.");
  const pending = new Set<Promise<unknown>>();
  let turn: { remaining: number; signal: AbortSignal; messages: ModelMessage[] } | undefined;

  async function invoke({ toolName, input }: HostToolInvocation) {
    const name = catalog.aliasToCanonical.get(toolName);
    if (!name || !Object.hasOwn(tools, name)) throw new Error("Unknown benchmark tool.");
    const tool = tools[name];
    const active = turn;
    if (!active) throw new Error("No active Codex turn.");
    active.signal.throwIfAborted();
    if (active.remaining-- <= 0) throw new Error("Benchmark tool limit reached. Finish the turn.");
    const start = Date.now();
    let output: unknown;
    let ok = false;
    try {
      if (!tool.execute || tool.needsApproval) {
        throw new Error("This tool cannot run unattended.");
      }
      const validated = await asSchema(tool.inputSchema).validate?.(input);
      if (validated && !validated.success) throw validated.error;
      active.signal.throwIfAborted();
      const result = await tool.execute(validated ? validated.value : input, {
        toolCallId: randomUUID(),
        messages: active.messages,
        abortSignal: active.signal,
        context: {},
      });
      if (result && typeof result === "object" && Symbol.asyncIterator in result) {
        for await (const part of result) output = part;
      } else {
        output = result;
      }
      ok = !isErrorOutput(output);
      return output;
    } catch (error) {
      output = error;
      throw error;
    } finally {
      // A turn can fail after a successful write. Record it before Codex resumes.
      calls.push({
        name,
        args: input,
        ok,
        ms: Date.now() - start,
        resultPreview: redactConnectionPasswords(preview(toolResultValue(output), previewLimit)),
        wroteKeys: ok ? writtenKeys(name, input, output) : [],
      });
    }
  }

  return {
    listTools: () => catalog.descriptors,
    async callTool(invocation: HostToolInvocation) {
      const call = invoke(invocation);
      pending.add(call);
      try {
        return await call;
      } finally {
        pending.delete(call);
      }
    },
    begin(signal: AbortSignal, messages: ModelMessage[]) {
      turn = { remaining: maxSteps, signal, messages };
    },
    async end() {
      // Closing the relay alone does not drain in-flight writes before reset.
      turn = undefined;
      await Promise.allSettled(pending);
    },
  };
}
