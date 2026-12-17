export interface DirectLocalStdioConnectParams {
  serverId: string;
  command: string;
  args: string[];
  timeout?: number;
}

interface StartupStdioServer {
  command: string;
  args: string[];
}

function stringArray(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    return null;
  }
  return value;
}

/**
 * Stdio servers declared in MCP_CONFIG_DATA, the server list the person who
 * started this process chose (`npm run dev:eval` sets it from
 * eval-servers.json). Only these may be launched without a Convex project.
 */
export function startupStdioServers(env: NodeJS.ProcessEnv): StartupStdioServer[] {
  const raw = env.MCP_CONFIG_DATA;
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // server/index.ts already reports an unparsable MCP_CONFIG_DATA.
    return [];
  }
  const servers = (parsed as { mcpServers?: unknown })?.mcpServers;
  if (!servers || typeof servers !== "object") return [];
  const result: StartupStdioServer[] = [];
  for (const config of Object.values(servers as Record<string, unknown>)) {
    if (!config || typeof config !== "object") continue;
    const { command, args, env: serverEnv, cwd } = config as Record<string, unknown>;
    if (typeof command !== "string" || !command) continue;
    // A server that needs its own env or cwd is not launched signed out:
    // the request could not prove it carries the same values.
    if (serverEnv && Object.keys(serverEnv as object).length > 0) continue;
    if (cwd) continue;
    const argList = stringArray(args);
    if (argList) result.push({ command, args: argList });
  }
  return result;
}

/**
 * Accepts a signed-out stdio connect in non-hosted local mode only when the
 * command and args exactly match a server from the startup config. Anything
 * else is refused, so a signed-out request still cannot spawn an arbitrary
 * local process. Requests already pass the local session-token check.
 */
export function parseAllowedStdioConnect(
  body: unknown,
  env: NodeJS.ProcessEnv,
  hostedMode: boolean,
): DirectLocalStdioConnectParams | null {
  if (hostedMode) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;

  const raw = body as Record<string, unknown>;
  const projectId = typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  if (projectId) return null;

  const serverId = typeof raw.serverId === "string" ? raw.serverId.trim() : "";
  if (!serverId) return null;

  const config = raw.serverConfig;
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  const record = config as Record<string, unknown>;
  if (typeof record.command !== "string" || !record.command) return null;
  if (record.env !== undefined || record.cwd !== undefined) return null;
  const args = stringArray(record.args);
  if (!args) return null;

  const allowed = startupStdioServers(env).some(
    (server) =>
      server.command === record.command &&
      server.args.length === args.length &&
      server.args.every((arg, index) => arg === args[index]),
  );
  if (!allowed) return null;

  const timeout =
    typeof record.timeout === "number" && Number.isFinite(record.timeout) && record.timeout > 0
      ? record.timeout
      : undefined;

  return { serverId, command: record.command, args, ...(timeout ? { timeout } : {}) };
}
