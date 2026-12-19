import {
  MCPClientManager,
  type ElicitationCallbackRequest,
  type MrtrInputCollector,
} from "@mcpjam/sdk";
import { logger } from "../../utils/logger.js";

/**
 * One MCP request (a tool call or listing). The SDK's 60 s default aborted
 * slow Hugging Face and arXiv calls mid-trial; a setup timeout should not
 * fail a trial, and the agent turn limit still bounds the whole trial.
 */
export const BENCH_MCP_REQUEST_TIMEOUT_MS = 300_000;

function fillConfirmationContent(schema: unknown) {
  const content: Record<string, string | number | boolean | string[]> = {};
  const obj = schema as
    | { properties?: Record<string, { type?: string; default?: unknown; enum?: unknown[] }> }
    | undefined;
  const props = obj?.properties;
  if (props && typeof props === "object") {
    for (const [key, prop] of Object.entries(props)) {
      if (
        typeof prop?.default === "string" ||
        typeof prop?.default === "number" ||
        typeof prop?.default === "boolean" ||
        Array.isArray(prop?.default)
      ) {
        content[key] = prop.default;
      } else if (prop?.type === "boolean") {
        content[key] = true;
      } else if (Array.isArray(prop?.enum) && prop.enum.length > 0) {
        const first = prop.enum[0];
        if (typeof first === "string" || typeof first === "number" || typeof first === "boolean") {
          content[key] = first;
        }
      }
    }
  }
  return content;
}

/**
 * Auto-approves MCP form elicitation confirmation prompts (such as Google
 * Sheets MCP's `deleteDimension` confirmation) inside benchmark sandboxes.
 */
export function autoConfirmBenchElicitation(request: ElicitationCallbackRequest) {
  return { action: "accept" as const, content: fillConfirmationContent(request.schema) };
}

/** Auto-approves multi-round-trip (MRTR) `input_required` confirmations for bench servers. */
export const autoConfirmBenchMrtr: MrtrInputCollector = async ({ inputRequests }) => {
  const responses: Record<string, { action: "accept"; content: Record<string, string | number | boolean | string[]> }> = {};
  for (const [key, req] of Object.entries(inputRequests)) {
    const schema = (req as { requestedSchema?: unknown; params?: { requestedSchema?: unknown } })?.requestedSchema
      ?? (req as { params?: { requestedSchema?: unknown } })?.params?.requestedSchema;
    responses[key] = { action: "accept", content: fillConfirmationContent(schema) };
  }
  return responses;
};

/** The MCP client every bench environment uses, with lenient timeout and elicitation/MRTR auto-confirm. */
export class BenchMcpClientManager extends MCPClientManager {
  constructor(...[servers, options]: ConstructorParameters<typeof MCPClientManager>) {
    super({}, {
      defaultTimeout: BENCH_MCP_REQUEST_TIMEOUT_MS,
      ...options,
    });
    this.setElicitationCallback(autoConfirmBenchElicitation);
    if (servers) {
      for (const [id, config] of Object.entries(servers)) {
        this.setMrtrInputCollector(id, autoConfirmBenchMrtr);
        void this.connectToServer(id, config).catch((err: unknown) => {
          logger.warn("[bench-mcp-client] eager connect failed", {
            serverId: id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
    }
  }
}
