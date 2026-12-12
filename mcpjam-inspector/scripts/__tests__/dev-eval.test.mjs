import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planEvalServers } from "../dev-eval.mjs";

test("warns only for servers with no local credential", () => {
  const { configData, warnings } = planEvalServers(
    {
      mcpServers: {
        Notion: { type: "http", url: "https://mcp.notion.com/mcp" },
        GitHub: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
        Excalidraw: { type: "http", url: "https://draw.example/mcp", localAuth: false },
      },
    },
    { servers: [{ url: "https://mcp.notion.com/mcp/", tokenFile: "tokens/notion.json" }] },
  );
  assert.deepEqual(warnings.length, 1);
  assert.match(warnings[0], /^GitHub/);
  assert.deepEqual(configData.mcpServers.Excalidraw, { type: "http", url: "https://draw.example/mcp" });
});

test("refuses headers in the server list", () => {
  assert.throws(
    () => planEvalServers({ mcpServers: { X: { url: "https://x.example/mcp", headers: { Authorization: "x" } } } }, {}),
    /local-secrets/,
  );
  assert.throws(() => planEvalServers({ mcpServers: {} }, {}), /non-empty/);
});

test("the committed list is valid and holds no headers", () => {
  const list = JSON.parse(readFileSync(new URL("../../eval-servers.json", import.meta.url), "utf8"));
  const { configData } = planEvalServers(list, { servers: [] });
  assert.ok(Object.keys(configData.mcpServers).length > 0);
});

test("servers saved without auto-connect get no credential warning", () => {
  const { configData, warnings } = planEvalServers(
    { mcpServers: { "Google Docs": { type: "http", url: "https://docsmcp.googleapis.com/mcp/v1", autoConnect: false } } },
    { servers: [] },
  );
  assert.deepEqual(warnings, []);
  assert.equal(configData.mcpServers["Google Docs"].autoConnect, false);
});

test("servers with no local credential are saved without connecting", () => {
  const { configData } = planEvalServers(
    {
      mcpServers: {
        Neon: { type: "http", url: "https://mcp.neon.tech/mcp?readonly=true" },
        Notion: { type: "http", url: "https://mcp.notion.com/mcp" },
        arXiv: { command: "uvx", args: ["arxiv-mcp-server"] },
      },
    },
    { servers: [{ url: "https://mcp.notion.com/mcp", tokenFile: "tokens/notion.json" }] },
  );
  assert.equal(configData.mcpServers.Neon.autoConnect, false);
  assert.equal(configData.mcpServers.Notion.autoConnect, undefined);
  assert.equal(configData.mcpServers.arXiv.autoConnect, undefined);
});
