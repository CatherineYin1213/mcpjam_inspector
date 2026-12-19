/**
 * Communication environment backend for WorkBench Email + Calendar (`gmail` +
 * `gcalendar`). Connects both Google MCP servers, snapshots messages and
 * calendar events against `data/workbench_comm/fixture.json`, maps test plus
 * addresses back to `@atlas.com`, and resets via `scripts/seed_env.py`.
 */
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { HOSTED_MODE } from "../../config.js";
import { localAuthHeaders, localCredentialProblem, runSeedReset } from "../mcp-util.js";
import { benchDir } from "../datasets/workbench.js";
import { googleAccessToken, hasGoogleToken } from "./crm-backends.js";

const GMAIL_MCP_URL = "https://gmailmcp.googleapis.com/mcp/v1";
const GCAL_MCP_URL = "https://calendarmcp.googleapis.com/mcp/v1";
const CAL_WINDOW = { timeMin: "2023-01-01T00:00:00Z", timeMax: "2025-01-01T00:00:00Z" };

export type CommEmailRow = {
  email_id: string;
  "inbox/outbox": string;
  "sender/recipient": string;
  subject: string;
  sent_datetime: string;
  body: string;
};

export type CommEventRow = {
  event_id: string;
  event_name: string;
  participant_email: string;
  event_start: string;
  duration: string;
};

export type CommSnapshot = {
  /** Seeded emails still active (not trashed). */
  emails: Map<string, CommEmailRow>;
  /** Extra sent/drafted messages created during the run. */
  extraEmails: Array<Partial<CommEmailRow> & { key: string }>;
  /** Seeded active events by WorkBench event_id. */
  events: Map<string, CommEventRow>;
  /** Untagged events created during the run. */
  extraEvents: Array<Partial<CommEventRow> & { key: string }>;
};

export function isGoogleCalendarNotification(headerMap: Map<string, string>): boolean {
  if (headerMap.has("x-google-calendar-notification")) return true;
  const sender = (headerMap.get("sender") ?? "").toLowerCase();
  return sender.includes("calendar-notification@google.com");
}

export function unmapTestAddress(address: string, accountEmail: string): string {
  const at = accountEmail.indexOf("@");
  if (at < 0) return address;
  const local = accountEmail.slice(0, at);
  const domain = accountEmail.slice(at + 1);
  const match = new RegExp(
    `^${local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\+([^@]+)@${domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
    "i",
  ).exec(address.trim());
  return match ? `${match[1]}@atlas.com` : address.trim();
}

function normalizeIsoToWb(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 19).replace("T", " ");
}

async function gmailListIds(token: string, query: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  for (;;) {
    const params = new URLSearchParams({ q: query, maxResults: "500", includeSpamTrash: "true" });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`Gmail list failed (${res.status}).`);
    const page = (await res.json()) as { messages?: Array<{ id: string }>; nextPageToken?: string };
    for (const msg of page.messages ?? []) ids.push(msg.id);
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }
  return ids;
}

async function fetchGmailMeta(
  token: string,
  id: string,
  format: "metadata" | "full",
): Promise<Record<string, unknown>> {
  const params =
    format === "metadata"
      ? "format=metadata&metadataHeaders=X-WorkBench-ID&metadataHeaders=Subject&metadataHeaders=To&metadataHeaders=From"
      : "format=full";
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Gmail message fetch failed (${res.status}).`);
  return (await res.json()) as Record<string, unknown>;
}

function decodeGmailBody(payload: Record<string, unknown> | undefined): string {
  if (!payload) return "";
  const body = payload.body as { data?: string } | undefined;
  if (body?.data) {
    return Buffer.from(body.data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  }
  const parts = payload.parts as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(parts)) return "";
  for (const part of parts) {
    const text = decodeGmailBody(part);
    if (text) return text;
  }
  return "";
}

async function listCalendarEvents(
  token: string,
  extraQuery: Record<string, string>,
): Promise<Array<Record<string, unknown>>> {
  const items: Array<Record<string, unknown>> = [];
  let pageToken: string | undefined;
  for (;;) {
    const params = new URLSearchParams({ maxResults: "2500", singleEvents: "true", ...extraQuery });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) throw new Error(`Calendar list failed (${res.status}).`);
    const page = (await res.json()) as {
      items?: Array<Record<string, unknown>>;
      nextPageToken?: string;
    };
    items.push(...(page.items ?? []));
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }
  return items;
}

export const commBackend = {
  id: "comm",
  suiteId: "workbench-comm",
  label: "Gmail + Google Calendar",
  product: "Gmail and Google Calendar",
  serverIds: ["gmail", "gcalendar"] as const,

  readiness(): string[] {
    if (HOSTED_MODE) return ["Runs only in a local build."];
    const problems: string[] = [];
    const gmailCred = localCredentialProblem(GMAIL_MCP_URL, "Gmail");
    if (gmailCred) problems.push(gmailCred);
    const gcalCred = localCredentialProblem(GCAL_MCP_URL, "Google Calendar");
    if (gcalCred) problems.push(gcalCred);
    if (!hasGoogleToken(true)) {
      problems.push("Missing ~/.mcpjam/tokens/google.json (or google-seed.json) for Comm snapshots/resets.");
    }
    return problems;
  },

  createManager(): MCPClientManager {
    return new BenchMcpClientManager({
      gmail: { url: GMAIL_MCP_URL, requestInit: { headers: localAuthHeaders(GMAIL_MCP_URL) } },
      gcalendar: { url: GCAL_MCP_URL, requestInit: { headers: localAuthHeaders(GCAL_MCP_URL) } },
    });
  },

  async snapshot(fixtureEmails: Map<string, CommEmailRow>): Promise<CommSnapshot> {
    const gmailToken = await googleAccessToken(true);
    const profileRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { Authorization: `Bearer ${gmailToken}` },
    });
    if (!profileRes.ok) throw new Error(`Gmail profile fetch failed (${profileRes.status}).`);
    const { emailAddress } = (await profileRes.json()) as { emailAddress: string };

    const activeIds = await gmailListIds(gmailToken, "label:workbench -in:trash");
    const activeSet = new Set(activeIds);
    const trashedIds = await gmailListIds(gmailToken, "label:workbench in:trash");
    const emails = new Map<string, CommEmailRow>();

    if (trashedIds.length === 0 && activeSet.size >= fixtureEmails.size) {
      for (const [id, row] of fixtureEmails) emails.set(id, row);
    } else {
      const trashedWorkBenchIds = new Set<string>();
      for (const mid of trashedIds) {
        const meta = await fetchGmailMeta(gmailToken, mid, "metadata");
        const headers = ((meta.payload as { headers?: Array<{ name: string; value: string }> })?.headers ?? []);
        const wbId = headers.find((h) => h.name.toLowerCase() === "x-workbench-id")?.value;
        if (wbId) trashedWorkBenchIds.add(wbId);
      }
      for (const [id, row] of fixtureEmails) {
        if (!trashedWorkBenchIds.has(id)) emails.set(id, row);
      }
    }

    const extraIds = await gmailListIds(gmailToken, "-label:workbench -in:trash (in:sent OR in:drafts)");
    const extraEmails: CommSnapshot["extraEmails"] = [];
    for (const mid of extraIds) {
      const full = await fetchGmailMeta(gmailToken, mid, "full");
      const headers = ((full.payload as { headers?: Array<{ name: string; value: string }> })?.headers ?? []);
      const headerMap = new Map(headers.map((h) => [h.name.toLowerCase(), h.value]));
      if (isGoogleCalendarNotification(headerMap)) continue;
      const recipientRaw = headerMap.get("to") ?? "";
      extraEmails.push({
        key: mid,
        "sender/recipient": unmapTestAddress(recipientRaw.replace(/^.*<([^>]+)>.*$/, "$1"), emailAddress),
        subject: headerMap.get("subject") ?? "",
        body: decodeGmailBody(full.payload as Record<string, unknown> | undefined),
      });
    }

    const calToken = await googleAccessToken(false);
    const seededEvents = await listCalendarEvents(calToken, {
      privateExtendedProperty: "seed=g2o-seed",
      showDeleted: "false",
    });
    const events = new Map<string, CommEventRow>();
    for (const ev of seededEvents) {
      if (ev.status === "cancelled") continue;
      const ext = (ev.extendedProperties as { private?: { workbench_id?: string } } | undefined)?.private;
      const wid = ext?.workbench_id;
      if (!wid) continue;
      const startIso = (ev.start as { dateTime?: string } | undefined)?.dateTime;
      const endIso = (ev.end as { dateTime?: string } | undefined)?.dateTime;
      const mins =
        startIso && endIso
          ? String(Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000))
          : "";
      const attendees = (ev.attendees as Array<{ email?: string }> | undefined) ?? [];
      events.set(wid, {
        event_id: wid,
        event_name: String(ev.summary ?? ""),
        participant_email: attendees[0]?.email
          ? unmapTestAddress(attendees[0].email, emailAddress)
          : "",
        event_start: normalizeIsoToWb(startIso),
        duration: mins,
      });
    }

    const windowEvents = await listCalendarEvents(calToken, CAL_WINDOW);
    const extraEvents: CommSnapshot["extraEvents"] = [];
    for (const ev of windowEvents) {
      const seedTag = (ev.extendedProperties as { private?: { seed?: string } } | undefined)?.private?.seed;
      if (seedTag === "g2o-seed" || ev.status === "cancelled") continue;
      const startIso = (ev.start as { dateTime?: string } | undefined)?.dateTime;
      const endIso = (ev.end as { dateTime?: string } | undefined)?.dateTime;
      const mins =
        startIso && endIso
          ? String(Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000))
          : "";
      const attendees = (ev.attendees as Array<{ email?: string }> | undefined) ?? [];
      extraEvents.push({
        key: String(ev.id ?? ev.summary ?? "event"),
        event_name: String(ev.summary ?? ""),
        participant_email: attendees[0]?.email
          ? unmapTestAddress(attendees[0].email, emailAddress)
          : "",
        event_start: normalizeIsoToWb(startIso),
        duration: mins,
      });
    }

    return { emails, extraEmails, events, extraEvents };
  },

  async reset(): Promise<string[]> {
    await runSeedReset({ benchDir: benchDir(), servers: ["gmail", "gcalendar"], prune: true });
    return [];
  },

  writtenKeys(_toolName: string, args: unknown, output: unknown): string[] {
    const keys = new Set<string>();
    const text = `${JSON.stringify(args ?? "")} ${JSON.stringify(output ?? "")}`;
    for (const m of text.match(/\b000\d{5}\b/g) ?? []) keys.add(m);
    return [...keys];
  },
};
