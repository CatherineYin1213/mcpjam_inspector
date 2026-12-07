import { ChevronDown } from "lucide-react";
import { useRef } from "react";
import { Button } from "@mcpjam/design-system/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@mcpjam/design-system/dropdown-menu";
import type {
  AgentClientSnapshot,
  AgentSessionClient,
} from "@/lib/agent-session-client";

export function CodexActions({
  state,
  client,
  onOpenSettings,
  empty = false,
}: {
  state: AgentClientSnapshot;
  client: AgentSessionClient;
  onOpenSettings: () => void;
  empty?: boolean;
}) {
  const openSettingsOnClose = useRef(false);
  const terminal =
    state.session?.state === "stopped" || state.session?.state === "crashed";
  if (state.connection !== "connected" || terminal) {
    const connecting =
      state.connection === "connecting" || state.connection === "restoring";
    return (
      <Button
        variant={empty ? "default" : "outline"}
        size="sm"
        aria-label={state.session ? "Reconnect Codex" : "Connect Codex"}
        disabled={connecting}
        onClick={() => void client.connect()}
      >
        {connecting
          ? "Connecting…"
          : state.session
            ? "Reconnect"
            : empty
              ? "Connect Codex"
              : "Connect"}
      </Button>
    );
  }
  if (!state.session) {
    return (
      <Button
        variant={empty ? "default" : "outline"}
        size="sm"
        aria-label="Set up Codex session"
        disabled={Boolean(state.pending)}
        onClick={onOpenSettings}
      >
        Start session
      </Button>
    );
  }
  if (empty) return null;
  if (state.view.busy && state.view.approvals.length === 0) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={Boolean(state.pending)}
        onClick={() => client.control("cancel")}
      >
        Stop response
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label="Codex session actions"
          disabled={Boolean(state.pending)}
        >
          Session <ChevronDown className="size-3" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (openSettingsOnClose.current) {
            event.preventDefault();
            openSettingsOnClose.current = false;
            onOpenSettings();
          }
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            openSettingsOnClose.current = true;
          }}
        >
          Session details
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            openSettingsOnClose.current = true;
          }}
        >
          New session
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => client.control("stop")}>
          Disconnect
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
