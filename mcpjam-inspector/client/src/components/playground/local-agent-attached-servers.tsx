/**
 * The MCP servers a local client session attaches, each expandable to the
 * tools it offers. Tools are listed through the Inspector's own connection
 * to the server, which is the connection the Playground forwards to the client.
 * Rows load as they come within a screen of the visible part of the list, in
 * one request per batch, so a server's tools are usually there before it is
 * opened, and servers far down a long list wait until scrolled toward.
 */
import { useCallback, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Tool } from "@modelcontextprotocol/client";
import { Button } from "@mcpjam/design-system/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@mcpjam/design-system/collapsible";
import { listToolsForServers } from "@/lib/apis/mcp-tools-api";
import { useSharedAppState } from "@/state/app-state-context";

type ServerTools =
  | { status: "loading" }
  | { status: "ready"; tools: Tool[] }
  | { status: "error" };

export interface AttachedServer {
  name: string;
  type: string;
}

export function LocalAgentAttachedServers({
  servers,
}: {
  servers: readonly AttachedServer[];
}) {
  const appState = useSharedAppState();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [toolsByServer, setToolsByServer] = useState<
    Record<string, ServerTools>
  >({});
  const requested = useRef(new Set<string>());
  const isConnected = (name: string) =>
    appState.servers[name]?.connectionStatus === "connected";

  const load = (names: readonly string[], again = false) => {
    const fresh = names.filter(
      (name) => isConnected(name) && (again || !requested.current.has(name)),
    );
    if (fresh.length === 0) return;
    for (const name of fresh) requested.current.add(name);
    const settle = (entryFor: (name: string) => ServerTools) =>
      setToolsByServer((current) => ({
        ...current,
        ...Object.fromEntries(fresh.map((name) => [name, entryFor(name)])),
      }));
    settle(() => ({ status: "loading" }));
    void listToolsForServers(fresh).then(
      (batch) =>
        settle((name) => {
          const result = batch.results[name];
          return result && !(name in batch.errors)
            ? { status: "ready", tools: result.tools }
            : { status: "error" };
        }),
      () => settle(() => ({ status: "error" })),
    );
  };
  const loadRef = useRef(load);
  loadRef.current = load;

  // One observer for the list, rooted at its scroll container so the margin
  // reaches rows just below the fold.
  const observer = useRef<IntersectionObserver | null>(null);
  const observeRow = useCallback((row: HTMLLIElement | null) => {
    if (!row || typeof IntersectionObserver === "undefined") return;
    observer.current ??= new IntersectionObserver(
      (entries) =>
        loadRef.current(
          entries.flatMap((entry) => {
            const name = entry.target.getAttribute("data-server-name");
            return entry.isIntersecting && name ? [name] : [];
          }),
        ),
      { root: scrollParent(row), rootMargin: "100% 0px" },
    );
    const rows = observer.current;
    rows.observe(row);
    return () => rows.unobserve(row);
  }, []);

  return (
    <ul className="space-y-1 text-xs text-foreground">
      {servers.map((server) => {
        const open = expanded.includes(server.name);
        const entry = toolsByServer[server.name];
        const tools = entry?.status === "ready" ? entry.tools : undefined;
        return (
          <li
            key={server.name}
            className="rounded border border-border/60 bg-muted/20"
            ref={observeRow}
            data-server-name={server.name}
          >
            <Collapsible
              open={open}
              onOpenChange={(next) => {
                if (next) load([server.name]);
                setExpanded((current) =>
                  next
                    ? [...current, server.name]
                    : current.filter((name) => name !== server.name),
                );
              }}
            >
              <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                <ChevronRight
                  className="h-3 w-3 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
                  aria-hidden
                />
                <span className="min-w-0 truncate font-medium">
                  {server.name}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  ({server.type})
                </span>
                {tools ? (
                  <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                    {tools.length} {tools.length === 1 ? "tool" : "tools"}
                  </span>
                ) : null}
              </CollapsibleTrigger>
              <CollapsibleContent className="border-t border-border/60 px-2 py-1.5">
                {!isConnected(server.name) ? (
                  <p className="text-muted-foreground">
                    {server.name} isn't connected in the Inspector. Connect it
                    in Servers to see its tools.
                  </p>
                ) : entry?.status === "error" ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-muted-foreground">
                      Couldn't list tools for {server.name}.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => load([server.name], true)}
                    >
                      Retry
                    </Button>
                  </div>
                ) : !tools ? (
                  <p className="text-muted-foreground">Loading tools…</p>
                ) : tools.length === 0 ? (
                  <p className="text-muted-foreground">
                    {server.name} offers no tools.
                  </p>
                ) : (
                  <ServerToolList serverName={server.name} tools={tools} />
                )}
              </CollapsibleContent>
            </Collapsible>
          </li>
        );
      })}
    </ul>
  );
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

function ServerToolList({
  serverName,
  tools,
}: {
  serverName: string;
  tools: readonly Tool[];
}) {
  return (
    <ul className="space-y-1.5" aria-label={`${serverName} tools`}>
      {tools.map((tool) => (
        <li key={tool.name} className="min-w-0">
          <p className="truncate font-mono text-[11px]" title={tool.name}>
            {tool.name}
          </p>
          {tool.description ? (
            <p
              className="line-clamp-2 text-[11px] text-muted-foreground"
              title={tool.description}
            >
              {tool.description}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
