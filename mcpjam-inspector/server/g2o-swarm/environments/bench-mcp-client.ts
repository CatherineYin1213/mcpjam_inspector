import { MCPClientManager } from "@mcpjam/sdk";

/**
 * One MCP request (a tool call or listing). The SDK's 60 s default aborted
 * slow Hugging Face and arXiv calls mid-trial; a setup timeout should not
 * fail a trial, and the agent turn limit still bounds the whole trial.
 */
export const BENCH_MCP_REQUEST_TIMEOUT_MS = 300_000;

/** The MCP client every bench environment uses, with the lenient request limit. */
export class BenchMcpClientManager extends MCPClientManager {
  constructor(...[servers, options]: ConstructorParameters<typeof MCPClientManager>) {
    super(servers, { defaultTimeout: BENCH_MCP_REQUEST_TIMEOUT_MS, ...options });
  }
}
