import { Check, Terminal, X } from "lucide-react";
import { CommandItem } from "@mcpjam/design-system/command";
import { cn } from "@/lib/utils";
import { resolveHostLogo } from "@/lib/host-logo";
import type { HostThemeMode } from "@/lib/client-styles";
import { HostChipLogo } from "@/components/hosts/host-chip";

export interface LocalAgentToggle {
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}

/** A coding agent offered in the client list, beside Codex. */
export interface LocalAgentListEntry extends LocalAgentToggle {
  id: string;
  label: string;
  /** Host name the logo is looked up by (see `resolveHostLogo`). */
  logoName: string;
}

export function LocalAgentTriggerChips({
  localCodex,
  localAgents = [],
  themeMode,
}: {
  localCodex?: LocalAgentToggle;
  localAgents?: readonly LocalAgentListEntry[];
  themeMode?: HostThemeMode | null;
}) {
  return (
    <>
      {localCodex?.selected && (
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-border/50 px-1.5 text-[10px] text-muted-foreground">
          <Terminal className="size-3" aria-hidden /> Codex
        </span>
      )}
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
  localCodex,
  localAgents = [],
  modalThemeMode,
}: {
  localCodex?: LocalAgentToggle;
  localAgents?: readonly LocalAgentListEntry[];
  modalThemeMode?: HostThemeMode | null;
}) {
  return (
    <>
      {localCodex?.selected && (
        <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 text-[11px]">
          <Terminal className="size-3" aria-hidden /> Codex
          <button
            type="button"
            aria-label="Remove Codex"
            onClick={() => localCodex.onSelectedChange(false)}
          >
            <X className="size-3" />
          </button>
        </span>
      )}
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
  localCodex,
  localAgents = [],
  limitReached,
  modalThemeMode,
  requestPopoverStayOpen,
}: {
  localCodex?: LocalAgentToggle;
  localAgents?: readonly LocalAgentListEntry[];
  limitReached: boolean;
  modalThemeMode?: HostThemeMode | null;
  requestPopoverStayOpen: () => void;
}) {
  return (
    <>
      {localCodex && (
        <CommandItem
          value="Codex this machine"
          disabled={!localCodex.selected && limitReached}
          onSelect={() => {
            requestPopoverStayOpen();
            localCodex.onSelectedChange(!localCodex.selected);
          }}
          className="cursor-pointer gap-2 px-2 py-1"
          data-testid="client-row-local-codex"
        >
          <Terminal className="size-4" aria-hidden />
          <span className="flex-1 text-sm">Codex</span>
          <span className="text-[10px] text-muted-foreground">
            This machine
          </span>
          <button
            type="button"
            aria-pressed={localCodex.selected}
            aria-label={
              localCodex.selected
                ? "Remove Codex from comparison"
                : "Compare with Codex"
            }
            disabled={!localCodex.selected && limitReached}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              requestPopoverStayOpen();
              localCodex.onSelectedChange(!localCodex.selected);
            }}
            className={cn(
              "flex size-4 items-center justify-center rounded border disabled:opacity-50",
              localCodex.selected
                ? "border-primary bg-primary"
                : "border-border",
            )}
          >
            {localCodex.selected && (
              <Check className="size-3 text-primary-foreground" />
            )}
          </button>
        </CommandItem>
      )}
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
