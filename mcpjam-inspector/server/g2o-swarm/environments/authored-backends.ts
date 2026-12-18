/**
 * Environment backends for `g2o-authored`: Visual (Excalidraw, draw.io, keyless
 * diagram MCP servers) and Cloud (Cloudflare Workers/KV/D1).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { HOSTED_MODE } from "../../config.js";
import {
  localAuthHeaders,
  localCredentialProblem,
  loadEvalEnv,
  runSeedReset,
} from "../mcp-util.js";
import { benchDir } from "../datasets/workbench.js";

const EXCALIDRAW_MCP_URL = "https://mcp.excalidraw.com/mcp";
const DRAWIO_MCP_URL = "https://mcp.draw.io/mcp";
const CLOUDFLARE_MCP_URL = "https://mcp.cloudflare.com/mcp";

export type CloudflareFixture = {
  workers: Array<{ name: string; compatibility_date: string; crons: string[] }>;
  kv_namespaces: Array<{ title: string; keys: Record<string, string> }>;
  d1_databases: Array<{ name: string; tables: Record<string, unknown[]> }>;
};

export type CloudflareSnapshot = {
  kv: Map<string, string>;
  workers: Set<string>;
};

export function loadCloudflareFixture(): CloudflareFixture {
  return JSON.parse(
    readFileSync(join(benchDir(), "data", "g2o_authored", "cloudflare_fixture.json"), "utf8"),
  ) as CloudflareFixture;
}

export const excalidrawBackend = {
  id: "excalidraw",
  suiteId: "authored-excalidraw",
  label: "Excalidraw",
  product: "Excalidraw",
  serverId: "excalidraw",
  readiness(): string[] {
    return HOSTED_MODE ? ["Runs only in a local build."] : [];
  },
  createManager(): MCPClientManager {
    return new BenchMcpClientManager({
      excalidraw: { url: EXCALIDRAW_MCP_URL },
    });
  },
};

export const drawioBackend = {
  id: "drawio",
  suiteId: "authored-drawio",
  label: "draw.io",
  product: "draw.io",
  serverId: "drawio",
  readiness(): string[] {
    return HOSTED_MODE ? ["Runs only in a local build."] : [];
  },
  createManager(): MCPClientManager {
    return new BenchMcpClientManager({
      drawio: { url: DRAWIO_MCP_URL },
    });
  },
};

async function cfGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Cloudflare API ${path} failed (${res.status}).`);
  const payload = (await res.json()) as { result: T };
  return payload.result;
}

export const cloudflareBackend = {
  id: "cloudflare",
  suiteId: "authored-cloudflare",
  label: "Cloudflare",
  product: "Cloudflare",
  serverId: "cloudflare",

  readiness(): string[] {
    if (HOSTED_MODE) return ["Runs only in a local build."];
    const problems: string[] = [];
    const cred = localCredentialProblem(CLOUDFLARE_MCP_URL, "Cloudflare");
    if (cred) problems.push(cred);
    const env = loadEvalEnv();
    if (!env.CLOUDFLARE_SEED_API_TOKEN && !env.CLOUDFLARE_API_TOKEN) {
      problems.push("Set CLOUDFLARE_SEED_API_TOKEN or CLOUDFLARE_API_TOKEN in ~/.mcpjam/eval.env.");
    }
    return problems;
  },

  createManager(): MCPClientManager {
    return new BenchMcpClientManager({
      cloudflare: {
        url: CLOUDFLARE_MCP_URL,
        requestInit: { headers: localAuthHeaders(CLOUDFLARE_MCP_URL) },
      },
    });
  },

  async snapshot(): Promise<CloudflareSnapshot> {
    const env = loadEvalEnv();
    const token = env.CLOUDFLARE_SEED_API_TOKEN || env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error("Missing CLOUDFLARE_SEED_API_TOKEN or CLOUDFLARE_API_TOKEN.");
    let accountId = env.CLOUDFLARE_ACCOUNT_ID;
    if (!accountId) {
      const accounts = await cfGet<Array<{ id: string }>>("/accounts", token);
      if (accounts.length !== 1) {
        throw new Error(`Set CLOUDFLARE_ACCOUNT_ID (token sees ${accounts.length} accounts).`);
      }
      accountId = accounts[0].id;
    }

    const kv = new Map<string, string>();
    const namespaces = await cfGet<Array<{ id: string; title: string }>>(
      `/accounts/${accountId}/storage/kv/namespaces?per_page=100`,
      token,
    );
    for (const ns of namespaces) {
      const keys = await cfGet<Array<{ name: string }>>(
        `/accounts/${accountId}/storage/kv/namespaces/${ns.id}/keys`,
        token,
      );
      for (const k of keys) {
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${ns.id}/values/${encodeURIComponent(k.name)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const text = await res.text();
        let value = text;
        try {
          const parsed = JSON.parse(text) as unknown;
          value = typeof parsed === "string" ? parsed : text;
        } catch {
          // Raw KV values can be plain text rather than JSON.
          value = text;
        }
        kv.set(`kv:${ns.title}/${k.name}`, value);
      }
    }

    const scripts = await cfGet<Array<{ id: string }>>(
      `/accounts/${accountId}/workers/scripts`,
      token,
    );
    return {
      kv,
      workers: new Set(scripts.map((s) => s.id)),
    };
  },

  async reset(): Promise<string[]> {
    await runSeedReset({ benchDir: benchDir(), servers: ["cloudflare"], prune: true });
    return [];
  },

  writtenKeys(_toolName: string, args: unknown, output: unknown): string[] {
    const keys = new Set<string>();
    const text = `${JSON.stringify(args ?? "")} ${JSON.stringify(output ?? "")}`;
    for (const m of text.match(/(?:config|feature|img):[a-z0-9-]+/gi) ?? []) keys.add(m);
    for (const m of text.match(/kestrel-[a-z0-9-]+/gi) ?? []) keys.add(m);
    return [...keys];
  },
};
