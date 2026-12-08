import { Check, X } from "lucide-react";
import { CommandItem } from "@mcpjam/design-system/command";
import { cn } from "@/lib/utils";
import { resolveHostLogo } from "@/lib/host-logo";
import type { HostThemeMode } from "@/lib/client-styles";
import { HostChipLogo } from "@/components/hosts/host-chip";

export interface LocalAgentToggle {
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}

/** A local coding agent offered in the client list (Codex, Copilot, Claude Code, ...). */
export interface LocalAgentListEntry extends LocalAgentToggle {
  id: string;
  label: string;
  /** Host name the logo is looked up by (see `resolveHostLogo`). */
  logoName: string;
}

export function LocalAgentTriggerChips({
  localAgents = [],
  themeMode,
}: {
  localAgents?: readonly LocalAgentListEntry[];
  themeMode?: HostThemeMode | null;
}) {
  return (
    <>
      {localAgents.map((agent) =>
        agent.selected ? (
          <span
            key={agent.id}
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-border/50 px-1.5 text-[10px] font-medium text-muted-foreground"
          >
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: agent.logoName }, themeMode)}
              name={agent.label}
              size="xs"
            />
            {agent.label}
          </span>
        ) : null,
      )}
    </>
  );
}

export function LocalAgentStripChips({
  localAgents = [],
  modalThemeMode,
}: {
  localAgents?: readonly LocalAgentListEntry[];
  modalThemeMode?: HostThemeMode | null;
}) {
  return (
    <>
      {localAgents.map((agent) =>
        agent.selected ? (
          <span
            key={agent.id}
            className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 text-[11px]"
          >
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: agent.logoName }, modalThemeMode)}
              name={agent.label}
              size="xs"
            />
            {agent.label}
            <button
              type="button"
              aria-label={`Remove ${agent.label}`}
              onClick={() => agent.onSelectedChange(false)}
            >
              <X className="size-3" />
            </button>
          </span>
        ) : null,
      )}
    </>
  );
}

export function LocalAgentCommandItems({
  localAgents = [],
  limitReached,
  modalThemeMode,
  requestPopoverStayOpen,
}: {
  localAgents?: readonly LocalAgentListEntry[];
  limitReached: boolean;
  modalThemeMode?: HostThemeMode | null;
  requestPopoverStayOpen: () => void;
}) {
  return (
    <>
      {localAgents.map((agent) => (
        <CommandItem
          key={agent.id}
          value={`${agent.label} ${agent.logoName} local acp`}
          disabled={!agent.selected && limitReached}
          onSelect={() => {
            requestPopoverStayOpen();
            agent.onSelectedChange(!agent.selected);
          }}
          className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
          data-testid={`client-row-${agent.id.replace(":", "-")}`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-[5px] border",
                agent.selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border/60 bg-transparent",
              )}
            >
              {agent.selected ? (
                <Check strokeWidth={3} className="size-2.5" />
              ) : null}
            </span>
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: agent.logoName }, modalThemeMode)}
              name={agent.label}
              size="xs"
            />
            <span className="truncate font-medium">{agent.label}</span>
          </div>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            This machine
          </span>
        </CommandItem>
      ))}
    </>
  );
}
