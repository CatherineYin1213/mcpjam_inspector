#!/usr/bin/env python3
"""Record the MCPMark Notion templates' fixture moment, for the per-iteration reset.

    python3 scripts/notion_hub.py --baseline 2026-12-13T22:35:00Z

Finds the MCPMark Source Hub and its templates and writes them, with the baseline
time, to data/mcpmark/notion_hub.json. The inspector's reset
(server/g2o-swarm/environments/notion-mcpmark.ts) restores every hub page edited
since then to the baseline. Pick a baseline after the templates finished copying
and before any task ran; run it again after reloading the templates.

Reads the Notion MCP sign-in from ~/.mcpjam/tokens/notion.json (written by the
inspector's local OAuth). The token is never printed; an expired one stops the
script, so start the inspector (which refreshes it) and try again.
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from seed.common import DATA, MCPJAM, SeedError  # noqa: E402

URL = "https://mcp.notion.com/mcp"
HUB_TITLE = "MCPMark Source Hub"
LINK = re.compile(r'<(page|database) url="https://app\.notion\.com/p/(\w+)"[^>]*>\s*([^<]*?)\s*<')


class Notion:
    """Minimal Streamable HTTP MCP client for the hosted Notion server."""

    def __init__(self):
        path = os.path.join(MCPJAM, "tokens", "notion.json")
        if not os.path.exists(path):
            raise SeedError("no Notion sign-in; connect Notion in the inspector first")
        with open(path, encoding="utf-8") as f:
            record = json.load(f)
        if (record.get("expires_at") or 0) - time.time() * 1000 < 60_000:
            raise SeedError("the Notion token has expired; start the inspector so it refreshes, then retry")
        self.token, self.session, self.next_id = record["access_token"], None, 0
        self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                "clientInfo": {"name": "g2o-notion-hub", "version": "1"}})
        self.rpc("notifications/initialized", notify=True)

    def rpc(self, method, params=None, notify=False):
        msg = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        if not notify:
            self.next_id += 1
            msg["id"] = self.next_id
        headers = {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json",
                   "Accept": "application/json, text/event-stream"}
        if self.session:
            headers["Mcp-Session-Id"] = self.session
        req = urllib.request.Request(URL, data=json.dumps(msg).encode(), headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=120) as resp:
            self.session = resp.headers.get("Mcp-Session-Id") or self.session
            body = resp.read().decode()
        if notify or not body.strip():
            return None
        if body.lstrip().startswith("{"):
            return json.loads(body)
        for line in body.splitlines():
            if line.startswith("data:"):
                data = json.loads(line[5:])
                if data.get("id") == msg.get("id"):
                    return data
        raise SeedError(f"notion: no reply to {method}")

    def tool(self, name, args):
        reply = self.rpc("tools/call", {"name": name, "arguments": args})
        result = reply.get("result") or {}
        text = (result.get("content") or [{}])[0].get("text", "")
        if result.get("isError") or "error" in reply:
            raise SeedError(f"notion {name}: {text[:300] or reply.get('error')}")
        return json.loads(text) if text.startswith("{") else text


def snapshot(notion):
    hits = notion.tool("notion-search", {"query": HUB_TITLE, "page_size": 5})["results"]
    hub = next((h for h in hits if h["title"] == HUB_TITLE and h["type"] == "page"), None)
    if hub is None:
        raise SeedError(f"no page titled {HUB_TITLE!r}; load the MCPMark templates first")
    page = notion.tool("notion-fetch", {"id": hub["id"]})
    content = (page.get("text", "") if isinstance(page, dict) else page).split("<content>", 1)[-1]
    templates = [{"id": pid, "title": title} for kind, pid, title in LINK.findall(content) if kind == "page"]
    return hub["id"], templates


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--baseline", required=True,
                        help="ISO 8601 time with a zone: after the templates loaded, before any task ran")
    args = parser.parse_args(argv)
    try:
        hub, templates = snapshot(Notion())
    except SeedError as err:
        print(f"✗ notion: {err}")
        return 1
    out = os.path.join(DATA, "mcpmark", "notion_hub.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"hub": hub, "baseline": args.baseline, "templates": templates}, f, indent=1)
        f.write("\n")
    print(f"✓ notion: {len(templates)} templates under {HUB_TITLE} -> {os.path.relpath(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
