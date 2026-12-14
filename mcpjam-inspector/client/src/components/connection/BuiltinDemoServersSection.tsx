import { useState } from "react";
import { Check, KeyRound, Loader2, Plus } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { Button } from "@mcpjam/design-system/button";
import { Card } from "@mcpjam/design-system/card";
import { cn } from "@mcpjam/design-system/cn";
import type { ServerWithName } from "@/hooks/use-app-state";
import type { ServerFormData } from "@/shared/types.js";
import {
  BUILTIN_DEMO_MCP_SERVERS,
  isBuiltinDemoServerConfigured,
  type BuiltinDemoServerAuth,
  type BuiltinDemoServerPreset,
} from "@/lib/builtin-demo-servers";

interface BuiltinDemoServersSectionProps {
  workspaceServers: Record<string, ServerWithName>;
  onConnect: (formData: ServerFormData) => void | Promise<void>;
  minimized?: boolean;
  canUseOAuth?: boolean;
}

export function BuiltinDemoServersSection({
  workspaceServers,
  onConnect,
  minimized = false,
  canUseOAuth = true,
}: BuiltinDemoServersSectionProps) {
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [selectedAuth, setSelectedAuth] =
    useState<BuiltinDemoServerAuth>("none");

  const available = BUILTIN_DEMO_MCP_SERVERS.filter(
    (preset) =>
      (canUseOAuth || preset.auth !== "oauth") &&
      !isBuiltinDemoServerConfigured(preset, workspaceServers),
  );
  if (available.length === 0) return null;

  const noAuthPresets = available.filter((preset) => preset.auth === "none");
  const oauthPresets = available.filter((preset) => preset.auth === "oauth");

  const activeAuth: BuiltinDemoServerAuth =
    selectedAuth === "none" && noAuthPresets.length === 0
      ? "oauth"
      : selectedAuth === "oauth" && oauthPresets.length === 0
        ? "none"
        : selectedAuth;
  const visiblePresets = activeAuth === "none" ? noAuthPresets : oauthPresets;
  const showCards = !minimized || expanded;

  const handleConnect = async (preset: BuiltinDemoServerPreset) => {
    setConnectingId(preset.id);
    try {
      await onConnect(preset.config);
    } finally {
      setConnectingId((current) => (current === preset.id ? null : current));
    }
  };

  return (
    <section
      aria-label="Built-in public MCP servers"
      data-testid="builtin-demo-servers-section"
      className={cn(
        "rounded-lg border border-border/50 bg-muted/15",
        minimized ? "space-y-2 p-2.5" : "space-y-3 p-3",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Quick Connect
          </h3>
          {showCards ? (
            <div
              role="tablist"
              aria-label="Filter built-in MCP servers by authentication"
              className="inline-flex items-center rounded-md border border-border/60 bg-background/70 p-0.5"
            >
              {noAuthPresets.length > 0 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAuth === "none"}
                  onClick={() => setSelectedAuth("none")}
                  data-testid="builtin-demo-tab-none"
                  className={cn(
                    "cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors",
                    activeAuth === "none"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  No sign-in ({noAuthPresets.length})
                </button>
              ) : null}
              {oauthPresets.length > 0 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeAuth === "oauth"}
                  onClick={() => setSelectedAuth("oauth")}
                  data-testid="builtin-demo-tab-oauth"
                  className={cn(
                    "cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors",
                    activeAuth === "oauth"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  OAuth ({oauthPresets.length})
                </button>
              ) : null}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">
              {noAuthPresets.length} public
              {oauthPresets.length > 0
                ? ` · ${oauthPresets.length} OAuth`
                : ""}
            </span>
          )}
        </div>

        {minimized ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => setExpanded((open) => !open)}
            data-testid="builtin-demo-servers-toggle"
          >
            {expanded
              ? `Hide (${available.length})`
              : `Show (${available.length})`}
          </Button>
        ) : null}
      </div>

      {showCards ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePresets.map((preset) => {
            const isConnecting = connectingId === preset.id;
            const isConnected = isBuiltinDemoServerConfigured(
              preset,
              workspaceServers,
            );
            const isOAuth = preset.auth === "oauth";
            return (
              <Card
                key={preset.id}
                data-testid={`builtin-demo-server-${preset.id}`}
                className="flex flex-col justify-between gap-3 border-border/60 bg-card p-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-card-foreground">
                      {preset.label}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge
                        variant="secondary"
                        className="text-[10px] font-normal"
                      >
                        {preset.category}
                      </Badge>
                      {isOAuth ? (
                        <Badge
                          variant="outline"
                          className="gap-1 text-[10px] font-normal text-muted-foreground"
                        >
                          <KeyRound className="size-2.5" />
                          OAuth
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {preset.description}
                  </p>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-full cursor-pointer text-xs"
                  disabled={connectingId !== null || isConnected}
                  onClick={() => void handleConnect(preset)}
                  data-testid={`builtin-demo-connect-${preset.id}`}
                >
                  {isConnecting ? (
                    <>
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      Connecting…
                    </>
                  ) : isConnected ? (
                    <>
                      <Check className="mr-1.5 size-3.5" />
                      Connected
                    </>
                  ) : isOAuth ? (
                    <>
                      <KeyRound className="mr-1.5 size-3.5" />
                      Connect with OAuth
                    </>
                  ) : (
                    <>
                      <Plus className="mr-1.5 size-3.5" />
                      Connect
                    </>
                  )}
                </Button>
              </Card>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
