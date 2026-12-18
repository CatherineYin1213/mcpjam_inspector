/**
 * Read-only servers for the answer-graded datasets: paper search (arXiv,
 * Hugging Face, PubMed) and web search (Tavily, Exa). They hold no account
 * state, so there is nothing to prepare or reset between sessions. URLs match
 * `mcpjam-inspector/eval-servers.json`; credentials, where a server takes one,
 * come from the local secrets that `npm run eval:setup` writes.
 */
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { HOSTED_MODE } from "../../config.js";
import { localAuthHeaders } from "../mcp-util.js";

export interface AnswerServer {
  /** Environment id, e.g. `arxiv`. */
  id: string;
  label: string;
  /** The product the simulated user and the labeller see. */
  product: string;
  serverId: string;
  readiness(): string[];
  createManager(): MCPClientManager;
}

function onPath(command: string): boolean {
  return (process.env.PATH ?? "")
    .split(delimiter)
    .some((dir) => dir && existsSync(join(dir, command)));
}

/**
 * A remote server. `needsLocalSecrets` marks one whose working setup comes from
 * a local-secret header (Tavily's keyless mode); the others work without it.
 */
function remote(args: {
  id: string;
  label: string;
  product: string;
  url: string;
  needsLocalSecrets?: boolean;
}): AnswerServer {
  const url = () => (args.id === "pubmed" ? process.env.G2O_PUBMED_MCP_URL?.trim() : undefined) || args.url;
  return {
    id: args.id,
    label: args.label,
    product: args.product,
    serverId: args.id,
    readiness() {
      if (HOSTED_MODE) return ["Runs only in a local build."];
      if (args.needsLocalSecrets && process.env.MCPJAM_LOCAL_SECRETS !== "1") {
        return [
          `Start the inspector with MCPJAM_LOCAL_SECRETS=1 (npm run dev:eval) so it can send the ${args.label} headers from npm run eval:setup.`,
        ];
      }
      return [];
    },
    createManager() {
      return new BenchMcpClientManager({
        [args.id]: { url: url(), requestInit: { headers: localAuthHeaders(url()) } },
      });
    },
  };
}

export const arxiv: AnswerServer = {
  id: "arxiv",
  label: "arXiv",
  product: "arXiv",
  serverId: "arxiv",
  readiness() {
    if (HOSTED_MODE) return ["Runs only in a local build."];
    return onPath("uvx") ? [] : ["arXiv runs locally with uv. Install it (brew install uv), then restart the inspector."];
  },
  createManager() {
    return new BenchMcpClientManager({ arxiv: { command: "uvx", args: ["arxiv-mcp-server"] } });
  },
};

export const huggingface = remote({
  id: "huggingface",
  label: "Hugging Face",
  product: "Hugging Face",
  url: "https://huggingface.co/mcp",
});

/**
 * Anthropic hosts this server for Claude clients; if it refuses the
 * connection, point `G2O_PUBMED_MCP_URL` at another PubMed MCP server.
 */
export const pubmed = remote({
  id: "pubmed",
  label: "PubMed",
  product: "PubMed",
  url: "https://pubmed.mcp.claude.com/mcp",
});

export const tavily = remote({
  id: "tavily",
  label: "Tavily",
  product: "Tavily web search",
  url: "https://mcp.tavily.com/mcp/",
  needsLocalSecrets: true,
});

export const exa = remote({
  id: "exa",
  label: "Exa",
  product: "Exa web search",
  url: "https://mcp.exa.ai/mcp",
});
