/**
 * Notion: the ten MCPMark templates under "MCPMark Source Hub", restored to the
 * moment they were loaded (`data/mcpmark/notion_hub.json`, written by
 * `scripts/notion_hub.py`). Uses the hosted Notion MCP with the developer's
 * local sign-in, the same connection Evaluate uses.
 *
 * Notion allows only a few calls a minute, so a reset cannot check every page.
 * It asks search for the hub's pages edited since the last reset, newest first,
 * and restores each to the baseline with `notion-restore-version` (a page with
 * its inline databases; a database with its rows). A page the agent created has
 * no baseline; restoring its parent removes it. Search indexes an edit within
 * about a minute, so the reset searches again after a short wait.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { MCPClientManager } from "@mcpjam/sdk";
import { BenchMcpClientManager } from "./bench-mcp-client.js";
import { benchDir } from "../datasets/workbench.js";
import type { RestorableEnvironment } from "../environment-restore.js";
import { localAuthHeaders, localCredentialProblem, toolResultValue } from "../mcp-util.js";

const NOTION_MCP_URL = "https://mcp.notion.com/mcp";
const SERVER_ID = "notion_mcpmark";
/** Edits reach Notion search within about a minute; search once more after this. */
const INDEX_LAG_MS = 60_000;
const SEARCH_PAGE = 50;
/** How long a restore takes to show up as an edit. */
const RESTORE_SETTLE_MS = 15_000;

const nextMinute = (ms: number) => Math.floor(ms / 60_000) * 60_000 + 60_000;

type Hub = { hub: string; baseline: string };
type State = { since?: string; restored?: Record<string, string> };

function hubFile(): string {
  return join(benchDir(), "data", "mcpmark", "notion_hub.json");
}

function stateFile(): string {
  return join(process.env.G2O_SWARM_RUNS_DIR?.trim() || join(homedir(), ".mcpjam", "g2o-swarm"), "notion-restore.json");
}

/** A missing file means "not set up" for the hub and "no reset yet" for the state. */
function readJson<T>(path: string): T | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls a Notion tool, waiting out the rate limit it reports. Returns the parsed text and whether it failed. */
async function call(
  manager: MCPClientManager,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; value: unknown; text: string }> {
  for (let attempt = 0; ; attempt++) {
    const result = await manager.executeTool(SERVER_ID, tool, args);
    const value = toolResultValue(result);
    const text = typeof value === "string" ? value : JSON.stringify(value);
    const wait = /rate limit[^.]*\.\s*Wait at least (\d+) seconds/i.exec(text);
    if (wait && attempt < 5) {
      await sleep((Number(wait[1]) + 1) * 1000);
      continue;
    }
    return { ok: !(result as { isError?: boolean } | null)?.isError, value, text };
  }
}

type Hit = { id: string; title: string; timestamp: string };

/** The hub's pages and databases whose last edit (minute precision) is at or after `since`. */
async function editedSince(manager: MCPClientManager, hub: string, since: string): Promise<Hit[]> {
  const { ok, value, text } = await call(manager, "notion-search", {
    query: "",
    page_url: hub,
    sort: "last_edited",
    page_size: SEARCH_PAGE,
    max_highlight_length: 0,
  });
  if (!ok) throw new Error(`notion-search failed: ${text.slice(0, 200)}`);
  const floor = since.slice(0, 16); // search timestamps are whole minutes
  return ((value as { results?: Hit[] }).results ?? []).filter((hit) => hit.timestamp.slice(0, 16) >= floor);
}

export const notionMcpmark: RestorableEnvironment = {
  id: "notion-mcpmark",
  label: "Notion (MCPMark templates)",
  serverNames: ["Notion", SERVER_ID],
  readiness() {
    const problems: string[] = [];
    if (!readJson<Hub>(hubFile())?.baseline) {
      problems.push("No Notion baseline. Run: python3 examples/evals/g2o-bench/scripts/notion_hub.py --baseline <time>");
    }
    const credential = localCredentialProblem(NOTION_MCP_URL, "Notion");
    if (credential) problems.push(credential);
    return problems;
  },
  async reset() {
    const hub = readJson<Hub>(hubFile());
    if (!hub) throw new Error("data/mcpmark/notion_hub.json is missing.");
    const state = readJson<State>(stateFile()) ?? {};
    const started = new Date().toISOString();
    const restored = { ...(state.restored ?? {}) };
    const leftovers: string[] = [];
    const manager: MCPClientManager = new BenchMcpClientManager({
      [SERVER_ID]: { url: NOTION_MCP_URL, requestInit: { headers: localAuthHeaders(NOTION_MCP_URL) } },
    });
    try {
      let lastRestore = 0;
      for (const round of [0, 1]) {
        if (round) await sleep(INDEX_LAG_MS);
        const hits = await editedSince(manager, hub.hub, state.since ?? hub.baseline);
        // A page this reset (or the last one) restored shows its own restore as an edit.
        const todo = hits.filter((hit) => !restored[hit.id] || hit.timestamp.slice(0, 16) > restored[hit.id].slice(0, 16));
        if (hits.length === SEARCH_PAGE) leftovers.push(`more than ${SEARCH_PAGE} edited Notion pages; check the hub by hand`);
        for (const hit of todo) {
          const res = await call(manager, "notion-restore-version", {
            page: hit.id,
            time: hub.baseline,
            include_inline_databases: true,
            user_confirmed: true, // the developer turned on G2O restore for this test workspace
          });
          if (res.ok) {
            lastRestore = Date.now();
            // The restore's own edit lands within seconds, in this minute or the next.
            restored[hit.id] = new Date(lastRestore + RESTORE_SETTLE_MS).toISOString();
          }
          // A page created after the baseline: its parent's restore removes it.
          else if (!/did not exist yet/i.test(res.text)) leftovers.push(`${hit.title}: ${res.text.slice(0, 160)}`);
        }
      }
      // Search keeps whole minutes, so an edit in the same minute as a restore would
      // look like the restore itself. Let that minute pass before the next holder starts.
      if (lastRestore) await sleep(Math.max(0, nextMinute(lastRestore + RESTORE_SETTLE_MS) - Date.now()));
    } finally {
      await manager.disconnectAllServers();
    }
    mkdirSync(dirname(stateFile()), { recursive: true });
    writeFileSync(stateFile(), JSON.stringify({ since: started, restored }, null, 1));
    return leftovers;
  },
};
