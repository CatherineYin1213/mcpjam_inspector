/**
 * Environment backends for WorkBench CRM across Databases (Neon, Supabase,
 * Google Sheets) and Finance (Stripe, Paddle sandboxes). Each backend exposes
 * the target MCP server, captures deterministic customer snapshots for
 * end-state diffing, and resets cleanly with `scripts/seed_env.py`.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { HOSTED_MODE } from "../../config.js";
import {
  localAuthHeaders,
  localCredentialProblem,
  loadEvalEnv,
  postgresMcpAuthHeaders,
  runSeedReset,
  writableUrl,
} from "../mcp-util.js";
import { benchDir } from "../datasets/workbench.js";

const execFileAsync = promisify(execFile);

export const CRM_FIELDS = [
  "customer_name",
  "customer_email",
  "customer_phone",
  "last_contact_date",
  "product_interest",
  "status",
  "follow_up_by",
  "assigned_to_email",
  "notes",
] as const;

export type CrmRow = {
  customer_id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  last_contact_date: string;
  product_interest: string;
  status: string;
  follow_up_by: string;
  assigned_to_email: string;
  notes: string;
};

export type CrmSnapshot = {
  rows: Map<string, CrmRow>;
  extra: Array<Partial<CrmRow> & { key: string }>;
};

export interface CrmBackend {
  id: "neon" | "supabase" | "gsheets" | "stripe" | "paddle";
  suiteId: string;
  label: string;
  product: string;
  serverId: string;
  datasetSubdir: "workbench_crm_db" | "workbench_crm";
  familyLabel: string;
  mappingText: string;
  readiness(): string[];
  createManager(): MCPClientManager;
  refreshManager?(current: MCPClientManager): Promise<MCPClientManager>;
  snapshot(): Promise<CrmSnapshot>;
  reset(): Promise<string[]>;
  writtenKeys(toolName: string, args: unknown, output: unknown): string[];
}

export type GoogleTokenRecord = {
  access_token?: string;
  expires_at?: number;
  refresh_token?: string;
  client_id?: string;
  client_secret?: string;
  token_endpoint?: string;
};

export function hasGoogleToken(preferSeed = false): boolean {
  const mcpjam = process.env.MCPJAM_HOME?.trim() || join(homedir(), ".mcpjam");
  const files = preferSeed ? ["google-seed.json", "google.json"] : ["google.json"];
  return files.some((name) => existsSync(join(mcpjam, "tokens", name)));
}

/** Reads and refreshes the local Google OAuth token created by `npm run eval:setup`. */
export async function googleAccessToken(preferSeed = false): Promise<string> {
  const mcpjam = process.env.MCPJAM_HOME?.trim() || join(homedir(), ".mcpjam");
  const files = preferSeed ? ["google-seed.json", "google.json"] : ["google.json"];
  const path = files.map((name) => join(mcpjam, "tokens", name)).find((p) => existsSync(p));
  if (!path) {
    throw new Error("Missing Google OAuth token (~/.mcpjam/tokens/google.json). Run `npm run eval:setup -- --only google`.");
  }
  const record = JSON.parse(readFileSync(path, "utf8")) as GoogleTokenRecord;
  if (record.access_token && (record.expires_at ?? 0) - Date.now() > 900_000) {
    return record.access_token;
  }
  if (!record.refresh_token) {
    throw new Error("Google OAuth token expired and has no refresh_token.");
  }
  const env = loadEvalEnv();
  const clientId = record.client_id || env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("Missing GOOGLE_CLIENT_ID for Google token refresh.");
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: record.refresh_token,
    client_id: clientId,
  });
  const secret = record.client_secret || env.GOOGLE_CLIENT_SECRET;
  if (secret) form.set("client_secret", secret);
  const endpoint = record.token_endpoint || "https://oauth2.googleapis.com/token";
  const res = await fetch(endpoint, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Google token refresh failed (${res.status}).`);
  const payload = (await res.json()) as { access_token: string; expires_in?: number };
  const expiresAt = Date.now() + (payload.expires_in ?? 3600) * 1000;
  const tmpPath = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(
    tmpPath,
    JSON.stringify({ ...record, access_token: payload.access_token, expires_at: expiresAt }, null, 2),
    { encoding: "utf8", mode: 0o600 },
  );
  renameSync(tmpPath, path);
  return payload.access_token;
}

export function pgEnvFromUrl(url: string): NodeJS.ProcessEnv {
  const parts = new URL(url);
  if (parts.protocol !== "postgres:" && parts.protocol !== "postgresql:") {
    throw new Error("Database URL must start with postgres:// or postgresql://");
  }
  return {
    ...process.env,
    PGHOST: parts.hostname || "",
    PGPORT: parts.port || "5432",
    PGUSER: decodeURIComponent(parts.username || ""),
    PGPASSWORD: decodeURIComponent(parts.password || ""),
    PGDATABASE: parts.pathname.replace(/^\//, "") || "postgres",
    PGSSLMODE: parts.searchParams.get("sslmode") || "require",
    ...(parts.searchParams.get("options") ? { PGOPTIONS: parts.searchParams.get("options")! } : {}),
  };
}

function crmKeysFrom(values: unknown[]): string[] {
  const keys = new Set<string>();
  const idRe = /\b000\d{5}\b/g;
  const stripeOrPaddleRe = /\b(?:cus|ctm)_[A-Za-z0-9]+\b/g;
  for (const val of values) {
    const text = typeof val === "string" ? val : JSON.stringify(val ?? "");
    for (const m of text.match(idRe) ?? []) keys.add(m);
    for (const m of text.match(stripeOrPaddleRe) ?? []) keys.add(m);
  }
  return [...keys];
}

function normalizeCrmRow(raw: Record<string, unknown>, idOverride?: string): CrmRow {
  return {
    customer_id: String(idOverride ?? raw.customer_id ?? ""),
    customer_name: String(raw.customer_name ?? ""),
    customer_email: String(raw.customer_email ?? ""),
    customer_phone: String(raw.customer_phone ?? ""),
    last_contact_date: String(raw.last_contact_date ?? ""),
    product_interest: String(raw.product_interest ?? ""),
    status: String(raw.status ?? ""),
    follow_up_by: String(raw.follow_up_by ?? ""),
    assigned_to_email: String(raw.assigned_to_email ?? ""),
    notes: String(raw.notes ?? ""),
  };
}

function pgCrmBackend(args: {
  id: "neon" | "supabase";
  label: string;
  product: string;
  mcpUrl: string;
  readonlyMcpUrl: string;
  apiKeyEnv: string;
  mcpEnvVar: string;
  dbUrlVar: string;
}): CrmBackend {
  const mcpUrl = () =>
    writableUrl(loadEvalEnv()[args.mcpEnvVar] || args.mcpUrl);
  const authHeaders = () =>
    postgresMcpAuthHeaders(mcpUrl(), args.readonlyMcpUrl, args.apiKeyEnv);
  return {
    id: args.id,
    suiteId: `workbench-crm-${args.id}`,
    label: args.label,
    product: args.product,
    serverId: args.id,
    datasetSubdir: "workbench_crm_db",
    familyLabel: `WorkBench CRM (${args.label}, 80 tasks)`,
    mappingText: `Use the ${args.product} SQL tools on table workbench_crm.customers (key column customer_id).`,
    readiness() {
      if (HOSTED_MODE) return ["Runs only in a local build."];
      const problems: string[] = [];
      if (!authHeaders().Authorization) {
        const cred = localCredentialProblem(args.readonlyMcpUrl, args.product);
        if (cred) problems.push(cred);
      }
      const env = loadEvalEnv();
      if (!env[args.dbUrlVar]) {
        problems.push(`Set ${args.dbUrlVar} in ~/.mcpjam/eval.env for writable CRM snapshots and resets.`);
      }
      return problems;
    },
    createManager() {
      const url = mcpUrl();
      return new BenchMcpClientManager({
        [args.id]: { url, requestInit: { headers: authHeaders() } },
      });
    },
    async snapshot() {
      const env = loadEvalEnv();
      const dbUrl = env[args.dbUrlVar];
      if (!dbUrl) throw new Error(`Missing ${args.dbUrlVar} in ~/.mcpjam/eval.env.`);
      const { stdout } = await execFileAsync(
        "psql",
        [
          "-X",
          "-A",
          "-t",
          "-c",
          "select coalesce(json_agg(t order by customer_id), '[]'::json) from workbench_crm.customers t",
        ],
        { env: pgEnvFromUrl(dbUrl), timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
      );
      const list = JSON.parse(stdout.trim() || "[]") as Record<string, unknown>[];
      const rows = new Map<string, CrmRow>();
      const extra: Array<Partial<CrmRow> & { key: string }> = [];
      for (const item of list) {
        const row = normalizeCrmRow(item);
        if (/^000\d{5}$/.test(row.customer_id)) rows.set(row.customer_id, row);
        else extra.push({ ...row, key: row.customer_id || row.customer_name });
      }
      return { rows, extra };
    },
    async reset() {
      await runSeedReset({ benchDir: benchDir(), servers: [args.id] });
      return [];
    },
    writtenKeys: (_name, a, output) => crmKeysFrom([a, output]),
  };
}

export const neonCrm = pgCrmBackend({
  id: "neon",
  label: "Neon",
  product: "Neon PostgreSQL",
  mcpUrl: "https://mcp.neon.tech/mcp",
  readonlyMcpUrl: "https://mcp.neon.tech/mcp?readonly=true",
  apiKeyEnv: "NEON_API_KEY",
  mcpEnvVar: "NEON_MCP_URL",
  dbUrlVar: "NEON_DATABASE_URL",
});

export const supabaseCrm = pgCrmBackend({
  id: "supabase",
  label: "Supabase",
  product: "Supabase PostgreSQL",
  mcpUrl: "https://mcp.supabase.com/mcp",
  readonlyMcpUrl: "https://mcp.supabase.com/mcp?read_only=true",
  apiKeyEnv: "SUPABASE_ACCESS_TOKEN",
  mcpEnvVar: "SUPABASE_MCP_URL",
  dbUrlVar: "SUPABASE_DATABASE_URL",
});

/** Parse raw Google Sheets `customers` values into a CRM snapshot, skipping blank cleared rows. */
export function parseGsheetsCrmValues(values: unknown[][]): CrmSnapshot {
  const [header = [], ...body] = values;
  const rows = new Map<string, CrmRow>();
  const extra: Array<Partial<CrmRow> & { key: string }> = [];
  for (const cells of body) {
    if (!cells || !cells.some((c) => String(c ?? "").trim() !== "")) continue;
    const rec: Record<string, unknown> = {};
    header.forEach((col, i) => {
      rec[String(col)] = cells[i] ?? "";
    });
    const row = normalizeCrmRow(rec);
    if (/^000\d{5}$/.test(row.customer_id)) rows.set(row.customer_id, row);
    else extra.push({ ...row, key: row.customer_id || row.customer_name });
  }
  return { rows, extra };
}

let gsheetsSpreadsheetId: string | null = null;
let gsheetsManagerToken: string | null = null;

export const gsheetsCrm: CrmBackend = {
  id: "gsheets",
  suiteId: "workbench-crm-gsheets",
  label: "Google Sheets",
  product: "Google Sheets",
  serverId: "gsheets",
  datasetSubdir: "workbench_crm_db",
  familyLabel: "WorkBench CRM (Google Sheets, 80 tasks)",
  get mappingText() {
    return gsheetsSpreadsheetId
      ? `Use the Google Sheets tools on spreadsheet "WorkBench CRM" (spreadsheetId: "${gsheetsSpreadsheetId}"), tab "customers".`
      : 'Use the Google Sheets tools on spreadsheet "WorkBench CRM", tab "customers".';
  },
  readiness() {
    const problems: string[] = [];
    const cred = localCredentialProblem("https://sheetsmcp.googleapis.com/mcp/v1", "Google Sheets");
    if (cred) problems.push(cred);
    if (!hasGoogleToken(false)) {
      problems.push("Missing ~/.mcpjam/tokens/google.json for Sheets snapshot/reset.");
    }
    return problems;
  },
  createManager() {
    const url = "https://sheetsmcp.googleapis.com/mcp/v1";
    const headers = localAuthHeaders(url);
    gsheetsManagerToken = headers.Authorization?.replace(/^Bearer\s+/i, "") ?? null;
    return new BenchMcpClientManager({
      gsheets: { url, requestInit: { headers } },
    });
  },
  async refreshManager(current) {
    const token = await googleAccessToken(false);
    if (token === gsheetsManagerToken) return current;
    await current.disconnectAllServers();
    gsheetsManagerToken = token;
    const url = "https://sheetsmcp.googleapis.com/mcp/v1";
    return new BenchMcpClientManager({
      gsheets: { url, requestInit: { headers: { Authorization: `Bearer ${token}` } } },
    });
  },
  async snapshot() {
    const token = await googleAccessToken(false);
    const headers = { Authorization: `Bearer ${token}` };
    const q = encodeURIComponent(
      "name = 'WorkBench CRM' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
    );
    const filesRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, { headers });
    if (!filesRes.ok) throw new Error(`Google Drive lookup failed (${filesRes.status}).`);
    const { files = [] } = (await filesRes.json()) as { files?: Array<{ id: string }> };
    if (!files[0]?.id) throw new Error('Spreadsheet "WorkBench CRM" not found.');
    gsheetsSpreadsheetId = files[0].id;
    const valuesRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${files[0].id}/values/customers?valueRenderOption=UNFORMATTED_VALUE`,
      { headers },
    );
    if (!valuesRes.ok) throw new Error(`Sheets values read failed (${valuesRes.status}).`);
    const { values = [] } = (await valuesRes.json()) as { values?: unknown[][] };
    return parseGsheetsCrmValues(values);
  },
  async reset() {
    await runSeedReset({ benchDir: benchDir(), servers: ["gsheets"] });
    return [];
  },
  writtenKeys: (_name, a, output) => crmKeysFrom([a, output]),
};

export const stripeFinance: CrmBackend = {
  id: "stripe",
  suiteId: "workbench-finance-stripe",
  label: "Stripe Sandbox",
  product: "Stripe",
  serverId: "stripe",
  datasetSubdir: "workbench_crm",
  familyLabel: "WorkBench CRM (Stripe sandbox, 80 tasks)",
  mappingText:
    "Each CRM customer is a Stripe customer whose metadata holds workbench_id, crm_status, product_interest, owner, owner_email, last_contact_date, follow_up_by, notes, and crm_email.",
  readiness() {
    const problems: string[] = [];
    const cred = localCredentialProblem("https://mcp.stripe.com", "Stripe");
    if (cred) problems.push(cred);
    const env = loadEvalEnv();
    const key = env.STRIPE_SEED_KEY || env.STRIPE_AGENT_KEY || "";
    if (!key) problems.push("Set STRIPE_SEED_KEY or STRIPE_AGENT_KEY in ~/.mcpjam/eval.env.");
    else if (key.includes("_live_")) problems.push("Refusing a Stripe live key; configure a sandbox key.");
    return problems;
  },
  createManager() {
    const url = "https://mcp.stripe.com";
    return new BenchMcpClientManager({
      stripe: { url, requestInit: { headers: localAuthHeaders(url) } },
    });
  },
  async snapshot() {
    const env = loadEvalEnv();
    const key = env.STRIPE_SEED_KEY || env.STRIPE_AGENT_KEY;
    if (!key || key.includes("_live_")) {
      throw new Error("Stripe sandbox key missing or invalid.");
    }
    const items: Array<Record<string, unknown>> = [];
    let after: string | undefined;
    for (;;) {
      const qs = new URLSearchParams({ limit: "100", ...(after ? { starting_after: after } : {}) });
      const res = await fetch(`https://api.stripe.com/v1/customers?${qs}`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) throw new Error(`Stripe customers list failed (${res.status}).`);
      const page = (await res.json()) as { data: Array<Record<string, unknown>>; has_more?: boolean };
      items.push(...page.data);
      if (!page.has_more || page.data.length === 0) break;
      after = String(page.data[page.data.length - 1].id);
    }
    const rows = new Map<string, CrmRow>();
    const extra: Array<Partial<CrmRow> & { key: string }> = [];
    for (const c of items) {
      const meta = (c.metadata ?? {}) as Record<string, string>;
      const id = meta.workbench_id ?? "";
      const row: CrmRow = {
        customer_id: id,
        customer_name: String(c.name ?? ""),
        customer_email: meta.crm_email ?? String(c.email ?? ""),
        customer_phone: String(c.phone ?? ""),
        last_contact_date: meta.last_contact_date ?? "",
        product_interest: meta.product_interest ?? "",
        status: meta.crm_status ?? "",
        follow_up_by: meta.follow_up_by ?? "",
        assigned_to_email: meta.owner_email ?? "",
        notes: meta.notes ?? "",
      };
      if (id) rows.set(id, row);
      else extra.push({ ...row, key: String(c.id ?? row.customer_name) });
    }
    return { rows, extra };
  },
  async reset() {
    await runSeedReset({ benchDir: benchDir(), servers: ["stripe"], prune: true });
    return [];
  },
  writtenKeys: (_name, a, output) => crmKeysFrom([a, output]),
};

export const paddleFinance: CrmBackend = {
  id: "paddle",
  suiteId: "workbench-finance-paddle",
  label: "Paddle Sandbox",
  product: "Paddle",
  serverId: "paddle",
  datasetSubdir: "workbench_crm",
  familyLabel: "WorkBench CRM (Paddle sandbox, 80 tasks)",
  mappingText:
    "Each CRM customer is an active Paddle customer whose custom_data holds workbench_id, crm_status, product_interest, owner, owner_email, last_contact_date, follow_up_by, notes, crm_email, and phone. Deleting a customer maps to archiving it (status=archived).",
  readiness() {
    const problems: string[] = [];
    const cred = localCredentialProblem("https://sandbox-mcp.paddle.com/mcp", "Paddle Sandbox");
    if (cred) problems.push(cred);
    const env = loadEvalEnv();
    const key = env.PADDLE_SEED_API_KEY || env.PADDLE_SANDBOX_API_KEY || "";
    if (!key.startsWith("pdl_sdbx_")) {
      problems.push("Set a Paddle sandbox key (pdl_sdbx_...) in ~/.mcpjam/eval.env.");
    }
    return problems;
  },
  createManager() {
    const url = "https://sandbox-mcp.paddle.com/mcp";
    return new BenchMcpClientManager({
      paddle: { url, requestInit: { headers: localAuthHeaders(url) } },
    });
  },
  async snapshot() {
    const env = loadEvalEnv();
    const key = env.PADDLE_SEED_API_KEY || env.PADDLE_SANDBOX_API_KEY || "";
    if (!key.startsWith("pdl_sdbx_")) throw new Error("Paddle sandbox key missing.");
    const items: Array<Record<string, unknown>> = [];
    let url: string | null = "https://sandbox-api.paddle.com/customers?per_page=200&status=active";
    while (url) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
      if (!res.ok) throw new Error(`Paddle customers list failed (${res.status}).`);
      const page = (await res.json()) as {
        data: Array<Record<string, unknown>>;
        meta?: { pagination?: { has_more?: boolean; next?: string } };
      };
      items.push(...page.data);
      url = page.meta?.pagination?.has_more ? page.meta.pagination.next ?? null : null;
    }
    const rows = new Map<string, CrmRow>();
    const extra: Array<Partial<CrmRow> & { key: string }> = [];
    for (const c of items) {
      const data = (c.custom_data ?? {}) as Record<string, string>;
      const id = data.workbench_id ?? "";
      const row: CrmRow = {
        customer_id: id,
        customer_name: String(c.name ?? ""),
        customer_email: data.crm_email ?? String(c.email ?? ""),
        customer_phone: data.phone ?? "",
        last_contact_date: data.last_contact_date ?? "",
        product_interest: data.product_interest ?? "",
        status: data.crm_status ?? "",
        follow_up_by: data.follow_up_by ?? "",
        assigned_to_email: data.owner_email ?? "",
        notes: data.notes ?? "",
      };
      if (id) rows.set(id, row);
      else extra.push({ ...row, key: String(c.id ?? row.customer_name) });
    }
    return { rows, extra };
  },
  async reset() {
    await runSeedReset({ benchDir: benchDir(), servers: ["paddle"], prune: true });
    return [];
  },
  writtenKeys: (_name, a, output) => crmKeysFrom([a, output]),
};
