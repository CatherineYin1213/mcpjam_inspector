/**
 * The MCP servers a local client session attaches, each expandable to the
 * tools it offers. Tools are listed through the Inspector's own connection
 * to the server, which is the connection the Playground forwards to the client.
 */
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { Tool } from "@modelcontextprotocol/client";
import { Button } from "@mcpjam/design-system/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@mcpjam/design-system/collapsible";
import { useAggregatedTools } from "@/hooks/use-aggregated-tools";
import { useSharedAppState } from "@/state/app-state-context";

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
  const isConnected = (name: string) =>
    appState.servers[name]?.connectionStatus === "connected";
  const listed = useMemo(
    () =>
      expanded.filter(
        (name) => appState.servers[name]?.connectionStatus === "connected",
      ),
    [expanded, appState.servers],
  );
  const { toolsByServer, loadingByServer, errorByServer, refetch } =
    useAggregatedTools(listed);

  return (
    <ul className="space-y-1 text-xs text-foreground">
      {servers.map((server) => {
        const open = expanded.includes(server.name);
        const tools = toolsByServer[server.name];
        return (
          <li
            key={server.name}
            className="rounded border border-border/60 bg-muted/20"
          >
            <Collapsible
              open={open}
              onOpenChange={(next) =>
                setExpanded((current) =>
                  next
                    ? [...current, server.name]
                    : current.filter((name) => name !== server.name),
                )
              }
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
                {open && tools ? (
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
                ) : errorByServer[server.name] ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-muted-foreground">
                      Couldn't list tools for {server.name}.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void refetch()}
                    >
                      Retry
                    </Button>
                  </div>
                ) : loadingByServer[server.name] || !tools ? (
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
