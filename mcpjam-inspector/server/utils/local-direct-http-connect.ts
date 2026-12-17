import type { Context } from "hono";
import "../types/hono";
import {
  describeError,
  isKnownProtocolVersion,
  isUnauthorized401,
  type HttpServerConfig,
  type McpProtocolVersion,
} from "@mcpjam/sdk";
import { HOSTED_MODE } from "../config.js";
import { ErrorCode, WebRouteError } from "../routes/web/errors.js";
import { logger } from "./logger.js";
import { withLocalSecretHeaders } from "./local-secret-overrides.js";
import { reportRouteFailure } from "./route-error-report.js";
import {
  buildConnectSuccessEnvelope,
  respondWithLocalRouteError,
} from "./local-server-resolver.js";
import { registerLocalMrtrCollector } from "../routes/mcp/mrtr.js";

export interface DirectLocalHttpConnectParams {
  serverId: string;
  url: URL;
  headers?: Record<string, string>;
  timeout?: number;
  mcpProtocolVersion?: McpProtocolVersion;
  capabilities?: Record<string, unknown>;
  clientCapabilities?: Record<string, unknown>;
}

function parseHeaderRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw === "string") {
      headers[key] = raw;
    }
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * Accepts direct HTTP-only connect payloads in non-hosted local mode when the
 * browser is signed out (no Convex projectId). Stdio configs are not handled
 * here: local-direct-stdio-connect.ts launches only the commands in the
 * startup server list, so a signed-out request cannot spawn anything else.
 */
export function parseDirectLocalHttpConnectBody(
  body: unknown,
): DirectLocalHttpConnectParams | null {
  if (HOSTED_MODE) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const raw = body as Record<string, unknown>;
  const projectId =
    typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  if (projectId) return null;

  const serverId = typeof raw.serverId === "string" ? raw.serverId.trim() : "";
  if (!serverId) return null;

  const rawConfig = raw.serverConfig;
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
    return null;
  }

  const configRecord = rawConfig as Record<string, unknown>;
  if ("command" in configRecord && configRecord.command !== undefined) {
    return null;
  }

  const rawUrl =
    typeof configRecord.url === "string" ? configRecord.url.trim() : "";
  if (!rawUrl) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  const requestInit =
    configRecord.requestInit && typeof configRecord.requestInit === "object"
      ? (configRecord.requestInit as Record<string, unknown>)
      : undefined;
  const headers = parseHeaderRecord(requestInit?.headers);
  const timeout =
    typeof configRecord.timeout === "number" &&
    Number.isFinite(configRecord.timeout) &&
    configRecord.timeout > 0
      ? configRecord.timeout
      : undefined;
  const mcpProtocolVersion =
    typeof configRecord.mcpProtocolVersion === "string" &&
    isKnownProtocolVersion(configRecord.mcpProtocolVersion)
      ? configRecord.mcpProtocolVersion
      : undefined;
  const capabilities =
    configRecord.capabilities &&
    typeof configRecord.capabilities === "object" &&
    !Array.isArray(configRecord.capabilities)
      ? (configRecord.capabilities as Record<string, unknown>)
      : undefined;
  const clientCapabilities =
    configRecord.clientCapabilities &&
    typeof configRecord.clientCapabilities === "object" &&
    !Array.isArray(configRecord.clientCapabilities)
      ? (configRecord.clientCapabilities as Record<string, unknown>)
      : undefined;

  return {
    serverId,
    url,
    ...(headers ? { headers } : {}),
    ...(timeout ? { timeout } : {}),
    ...(mcpProtocolVersion ? { mcpProtocolVersion } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(clientCapabilities ? { clientCapabilities } : {}),
  };
}

export async function executeDirectLocalHttpConnect(
  c: Context,
  params: DirectLocalHttpConnectParams,
  options: { removeOnFailure: boolean },
) {
  const mcpClientManager = c.mcpClientManager;
  // Credentials kept on this machine (MCPJAM_LOCAL_SECRETS=1, never hosted)
  // apply here as on the signed-in path in local-server-resolver.ts.
  const headers = withLocalSecretHeaders(params.url, params.headers ?? {}, {
    hostedMode: HOSTED_MODE,
    warn: (message, context) => logger.warn(message, context),
    info: (message, context) => logger.info(message, context),
  });
  const connectConfig: HttpServerConfig = {
    url: params.url.toString(),
    ...(Object.keys(headers).length > 0 ? { requestInit: { headers } } : {}),
    ...(params.timeout ? { timeout: params.timeout } : {}),
    ...(params.mcpProtocolVersion
      ? { mcpProtocolVersion: params.mcpProtocolVersion }
      : {}),
    ...(params.capabilities ? { capabilities: params.capabilities } : {}),
    ...(params.clientCapabilities
      ? { clientCapabilities: params.clientCapabilities }
      : {}),
  };

  try {
    await mcpClientManager.disconnectServer(params.serverId);
  } catch (error) {
    logger.debug("No existing local HTTP server to disconnect before connect", {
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
        logger.debug("Failed to remove MCP server after direct HTTP failure", {
          serverId: params.serverId,
          error:
            cleanupError instanceof Error
              ? cleanupError.message
              : String(cleanupError),
        });
      }
    }

    if (isUnauthorized401(error)) {
      return respondWithLocalRouteError(
        c,
        new WebRouteError(
          401,
          ErrorCode.UNAUTHORIZED,
          `Server "${params.serverId}" requires authorization.`,
          {
            oauthRequired: true,
            serverId: params.serverId,
            serverName: params.serverId,
            serverUrl: params.url.toString(),
          },
          describeError(error, { surface: "mcpServer" }),
        ),
      );
    }

    reportRouteFailure("[mcp/connect] direct local HTTP connect failed", error, {
      source: "mcp.connect.direct",
      hop: "user_server_hop",
    });

    const failureMessage =
      error instanceof Error ? error.message : "Unknown error";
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
