/**
 * Who may be handed the session token without an access link: a browser on
 * this machine, talking to this server by a loopback name.
 *
 * Every condition must hold. The TCP peer is a loopback address, so another
 * machine on the network is refused. The `Host` is a loopback name, so a DNS
 * rebinding page (`Host: attacker.example`) and a tunnel (`Host:
 * x.tunnels.mcpjam.com`, whose relay client connects from loopback) are
 * refused. No forwarding header names a tunnel or a remote client, so a local
 * proxy in front of the server cannot launder a remote request. An `Origin`,
 * when sent, is a loopback origin, so another site cannot read the answer.
 *
 * The Vite dev server proxies `/api` from loopback with `changeOrigin`, so it
 * refuses non-loopback peers itself (`client/vite.config.ts`).
 */
import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { isLocalhostRequest } from "./localhost-check.js";

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const value = address.trim().toLowerCase().replace(/^::ffff:/, "");
  return value === "::1" || /^127(\.\d{1,3}){3}$/.test(value);
}

function peerAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

function isLoopbackOrigin(origin: string): boolean {
  if (!URL.canParse(origin)) return false;
  return isLocalhostRequest(new URL(origin).host);
}

export function mayHandOffSessionToken(c: Context): boolean {
  const host = c.req.header("Host");
  const forwardedHost = c.req.header("X-Forwarded-Host");
  const forwardedFor = c.req.header("X-Forwarded-For");
  const origin = c.req.header("Origin");
  return (
    isLoopbackAddress(peerAddress(c)) &&
    isLocalhostRequest(host) &&
    (forwardedHost === undefined || isLocalhostRequest(forwardedHost)) &&
    (forwardedFor === undefined ||
      forwardedFor.split(",").every((entry) => isLoopbackAddress(entry))) &&
    (origin === undefined || isLoopbackOrigin(origin))
  );
}
