import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// A bench dir with a baseline, and a runs dir for the reset's state file.
const bench = mkdtempSync(join(tmpdir(), "g2o-bench-"));
mkdirSync(join(bench, "data", "mcpmark"), { recursive: true });
writeFileSync(
  join(bench, "data", "mcpmark", "notion_hub.json"),
  JSON.stringify({ hub: "hub1", baseline: "2026-12-13T22:35:00Z", objects: [] }),
);
const runs = mkdtempSync(join(tmpdir(), "g2o-runs-"));
const saved = { bench: process.env.G2O_BENCH_DIR, runs: process.env.G2O_SWARM_RUNS_DIR };
process.env.G2O_BENCH_DIR = bench;
process.env.G2O_SWARM_RUNS_DIR = runs;
afterAll(() => {
  process.env.G2O_BENCH_DIR = saved.bench;
  process.env.G2O_SWARM_RUNS_DIR = saved.runs;
});

type Hit = { id: string; title: string; timestamp: string };
let searches: Hit[][] = [];
const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
const text = (value: unknown, isError = false) => ({ isError, content: [{ type: "text", text: JSON.stringify(value) }] });

vi.mock("@mcpjam/sdk", () => ({
  MCPClientManager: class {
    async executeTool(_server: string, tool: string, args: Record<string, unknown>) {
      calls.push({ tool, args });
      if (tool === "notion-search") return text({ results: searches.shift() ?? [] });
      if (args.page === "new-page") return text({ message: "The page did not exist yet at that time." }, true);
      if (args.page === "locked") return text({ message: "You do not have edit access." }, true);
      return text({ status: "started" });
    }
    async disconnectAllServers() {}
  },
}));
vi.mock("../mcp-util.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mcp-util.js")>()),
  localAuthHeaders: () => ({}),
}));

const { notionMcpmark } = await import("../environments/notion-mcpmark.js");

async function reset(): Promise<string[]> {
  vi.useFakeTimers();
  try {
    const done = notionMcpmark.reset();
    await vi.runAllTimersAsync();
    return await done;
  } finally {
    vi.useRealTimers();
  }
}

beforeEach(() => {
  calls.length = 0;
});

describe("Notion MCPMark reset", () => {
  it("restores pages edited since the baseline, skips pages created after it, and reports the rest", async () => {
    searches = [
      [
        { id: "page-a", title: "Online Resume", timestamp: "2026-12-14T02:41:00.000Z" },
        { id: "new-page", title: "Agent notes", timestamp: "2026-12-14T02:41:00.000Z" },
        { id: "locked", title: "Team Projects", timestamp: "2026-12-14T02:40:00.000Z" },
        { id: "old", title: "Toronto Guide", timestamp: "2026-12-13T22:30:00.000Z" },
      ],
      [{ id: "page-b", title: "Trading bot", timestamp: "2026-12-14T02:42:00.000Z" }],
    ];
    const leftovers = await reset();
    const restored = calls.filter((c) => c.tool === "notion-restore-version").map((c) => c.args.page);
    expect(restored).toEqual(["page-a", "new-page", "locked", "page-b"]);
    expect(calls.find((c) => c.tool === "notion-restore-version")?.args).toMatchObject({
      time: "2026-12-13T22:35:00Z",
      include_inline_databases: true,
    });
    expect(leftovers).toHaveLength(1);
    expect(leftovers[0]).toContain("Team Projects");
  });

  it("searches from the last reset and does not restore its own restores again", async () => {
    const state = JSON.parse(readFileSync(join(runs, "notion-restore.json"), "utf8"));
    expect(state.restored["page-a"]).toBeDefined();
    searches = [[{ id: "page-a", title: "Online Resume", timestamp: state.restored["page-a"] }], []];
    expect(await reset()).toEqual([]);
    expect(calls.filter((c) => c.tool === "notion-restore-version")).toHaveLength(0);
  });
});
