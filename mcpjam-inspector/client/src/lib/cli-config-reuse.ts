/**
 * Which servers from a CLI config (`MCP_CONFIG_DATA`, for example
 * `npm run dev:eval`) can keep their live connection on page load.
 *
 * The local server keeps MCP connections open across a browser reload, but the
 * CLI config is applied on every load. Without this check each load reconnected
 * every listed server: N handshakes and N "Connected" toasts per refresh. A
 * server keeps its connection when the local server reports it connected at
 * the same address, so an edited list still reconnects the servers that
 * changed. The startup status sync (`SYNC_AGENT_STATUS`) puts live servers
 * into the page state, so a kept server still shows as connected.
 */

type RuntimeServer = {
  id?: unknown;
  status?: unknown;
  config?: { url?: unknown; command?: unknown; args?: unknown } | null;
};

type CliServer = {
  name?: unknown;
  url?: unknown;
  command?: unknown;
  args?: unknown;
};

function normalizeAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCommand(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeArgs(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const args: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    args.push(item);
  }
  return args;
}

function sameArgs(a: unknown, b: unknown): boolean {
  const left = normalizeArgs(a);
  const right = normalizeArgs(b);
  if (!left || !right || left.length !== right.length) return false;
  return left.every((arg, index) => arg === right[index]);
}

export function cliServersToKeep(args: {
  runtimeServers: readonly RuntimeServer[];
  cliServers: readonly CliServer[];
}): Set<string> {
  const connected = new Map<string, RuntimeServer>();
  for (const server of args.runtimeServers) {
    if (typeof server.id === "string" && server.status === "connected") {
      connected.set(server.id, server);
    }
  }
  const keep = new Set<string>();
  for (const server of args.cliServers) {
    const name = typeof server.name === "string" ? server.name : null;
    if (!name) continue;
    const live = connected.get(name);
    if (!live) continue;
    const cliUrl = normalizeAddress(server.url);
    const cliCommand = normalizeCommand(server.command);
    const sameAddress = cliUrl
      ? cliUrl === normalizeAddress(live.config?.url)
      : cliCommand !== null &&
        cliCommand === normalizeCommand(live.config?.command) &&
        sameArgs(server.args, live.config?.args);
    if (sameAddress) keep.add(name);
  }
  return keep;
}
