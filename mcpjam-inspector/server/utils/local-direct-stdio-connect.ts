import type { Context } from "hono";
import "../types/hono";
import { describeError, type StdioServerConfig } from "@mcpjam/sdk";
import { HOSTED_MODE } from "../config.js";
import { logger } from "./logger.js";
import { reportRouteFailure } from "./route-error-report.js";
import { buildConnectSuccessEnvelope } from "./local-server-resolver.js";
import { registerLocalMrtrCollector } from "../routes/mcp/mrtr.js";
import {
  parseAllowedStdioConnect,
  type DirectLocalStdioConnectParams,
} from "./local-stdio-allowlist.js";

/** The request body's stdio launch, if this process allows it signed out. */
export function parseDirectLocalStdioConnectBody(
  body: unknown,
): DirectLocalStdioConnectParams | null {
  return parseAllowedStdioConnect(body, process.env, HOSTED_MODE);
}

export async function executeDirectLocalStdioConnect(
  c: Context,
  params: DirectLocalStdioConnectParams,
  options: { removeOnFailure: boolean },
) {
  const mcpClientManager = c.mcpClientManager;
  const connectConfig: StdioServerConfig = {
    command: params.command,
    args: params.args,
    ...(params.timeout ? { timeout: params.timeout } : {}),
  };

  try {
    await mcpClientManager.disconnectServer(params.serverId);
  } catch (error) {
    logger.debug("No existing local stdio server to disconnect before connect", {
      serverId: params.serverId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  registerLocalMrtrCollector(mcpClientManager, params.serverId);

  try {
    await mcpClientManager.connectToServer(params.serverId, connectConfig);
  } catch (error) {
    if (options.removeOnFailure) {
      try {
        await mcpClientManager.removeServer(params.serverId);
      } catch (cleanupError) {
        logger.debug("Failed to remove MCP server after direct stdio failure", {
          serverId: params.serverId,
          error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
        });
      }
    }

    reportRouteFailure("[mcp/connect] direct local stdio connect failed", error, {
      source: "mcp.connect.direct",
      hop: "user_server_hop",
    });

    const failureMessage = error instanceof Error ? error.message : "Unknown error";
    return c.json(
      {
        success: false,
        error: failureMessage,
        serverName: params.serverId,
        details: failureMessage,
        normalized: describeError(error, { surface: "mcpServer" }),
      },
      500,
    );
  }

  return c.json(buildConnectSuccessEnvelope(mcpClientManager, params.serverId));
}
