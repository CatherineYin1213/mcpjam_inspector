import type { Context, MiddlewareHandler } from "hono";
import { HOSTED_MODE, LOCAL_AGENT_SESSIONS_ENABLED } from "../config.js";
import { validateToken } from "../services/session-token.js";
import { isLocalhostRequest } from "../utils/localhost-check.js";
import { isAllowedRequestOrigin } from "./origin-validation.js";

// The launcher issues a new private link on every start. A general host
// allowlist or a forwarded loopback address must never opt a host into ACP.
function isDemoAgentOrigin(c: Context, origin: string): boolean {
  if (
    process.env.MCPJAM_LOCAL_DEMO !== "true" ||
    process.env.MCPJAM_DEMO_AGENTS !== "true" ||
    origin !== process.env.MCPJAM_PUBLIC_ORIGIN ||
    !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin) ||
    origin === process.env.MCPJAM_LOCAL_SANDBOX_ORIGIN
  ) return false;
  const host = new URL(origin).host;
  const forwarded = c.req.header("x-forwarded-host");
  return (
    c.req.header("host") === host &&
    new URL(c.req.url).host === host &&
    c.req.header("x-forwarded-proto") === "https" &&
    (forwarded === undefined || forwarded === host)
  );
}

const setupPrefix = "/api/mcp/computers/local-browser/";
const setupActions = new Set([
  "consent/grant", "consent/verify", "consent/revoke", "enable-clients", "install",
]);

export function isDemoBrowserSetup(c: Context): boolean {
  if (HOSTED_MODE || !LOCAL_AGENT_SESSIONS_ENABLED || !c.req.path.startsWith(setupPrefix))
    return false;
  const action = c.req.path.slice(setupPrefix.length);
  const status = c.req.method === "GET" && action === "status";
  if (!status && (c.req.method !== "POST" || !setupActions.has(action))) return false;
  // Browsers omit Origin on same-origin GET. Only the read-only status
  // endpoint may use Fetch Metadata alongside the exact host and token.
  const origin = c.req.header("origin") ??
    (status && c.req.header("sec-fetch-site") === "same-origin"
      ? process.env.MCPJAM_PUBLIC_ORIGIN : undefined);
  if (!origin || !isDemoAgentOrigin(c, origin) || !isAllowedRequestOrigin(origin))
    return false;
  const header = c.req.header("X-MCP-Session-Auth");
  return header?.startsWith("Bearer ") === true && validateToken(header.slice(7));
}

export function isLocalAgentBrowserRequest(c: Context): boolean {
  if (HOSTED_MODE || !LOCAL_AGENT_SESSIONS_ENABLED) return false;
  const origin = c.req.header("origin");
  if (!origin || !URL.canParse(origin) || !isAllowedRequestOrigin(origin)) {
    return false;
  }
  const local =
    isLocalhostRequest(new URL(origin).hostname) &&
    isLocalhostRequest(c.req.header("host")) &&
    isLocalhostRequest(new URL(c.req.url).hostname);
  if (!local && !isDemoAgentOrigin(c, origin)) return false;
  const header = c.req.header("X-MCP-Session-Auth");
  return header?.startsWith("Bearer ") === true && validateToken(header.slice(7));
}

/** Keep the existing member gates for callers without local browser access. */
export function allowLocalAgentSession(memberGate: MiddlewareHandler): MiddlewareHandler {
  return (c, next) =>
    isLocalAgentBrowserRequest(c) ? next() : memberGate(c, next);
}
