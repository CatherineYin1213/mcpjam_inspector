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

export function LocalAgentTriggerChips({
  localCodex,
  localCopilot,
  themeMode,
}: {
  localCodex?: LocalAgentToggle;
  localCopilot?: LocalAgentToggle;
  themeMode?: HostThemeMode | null;
}) {
  return (
    <>
      {localCodex?.selected && (
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-border/50 px-1.5 text-[10px] text-muted-foreground">
          <Terminal className="size-3" aria-hidden /> Codex
        </span>
      )}
      {localCopilot?.selected ? (
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-border/50 px-1.5 text-[10px] font-medium text-muted-foreground">
          <HostChipLogo
            logoSrc={resolveHostLogo({ name: "Copilot CLI" }, themeMode)}
            name="Copilot"
            size="xs"
          />
          Copilot
        </span>
      ) : null}
    </>
  );
}

export function LocalAgentStripChips({
  localCodex,
  localCopilot,
  modalThemeMode,
}: {
  localCodex?: LocalAgentToggle;
  localCopilot?: LocalAgentToggle;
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
      {localCopilot?.selected ? (
        <span className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 text-[11px]">
          <HostChipLogo
            logoSrc={resolveHostLogo({ name: "Copilot CLI" }, modalThemeMode)}
            name="Copilot"
            size="xs"
          />
          Copilot
          <button
            type="button"
            aria-label="Remove Copilot"
            onClick={() => localCopilot.onSelectedChange(false)}
          >
            <X className="size-3" />
          </button>
        </span>
      ) : null}
    </>
  );
}

export function LocalAgentCommandItems({
  localCodex,
  localCopilot,
  limitReached,
  modalThemeMode,
  requestPopoverStayOpen,
}: {
  localCodex?: LocalAgentToggle;
  localCopilot?: LocalAgentToggle;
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
      {localCopilot ? (
        <CommandItem
          key="local:copilot"
          value="Copilot GitHub Copilot local acp"
          disabled={!localCopilot.selected && limitReached}
          onSelect={() => {
            requestPopoverStayOpen();
            localCopilot.onSelectedChange(!localCopilot.selected);
          }}
          className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs"
          data-testid="client-row-local-copilot"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-[5px] border",
                localCopilot.selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border/60 bg-transparent",
              )}
            >
              {localCopilot.selected ? (
                <Check strokeWidth={3} className="size-2.5" />
              ) : null}
            </span>
            <HostChipLogo
              logoSrc={resolveHostLogo({ name: "Copilot CLI" }, modalThemeMode)}
              name="Copilot"
              size="xs"
            />
            <span className="truncate font-medium">Copilot</span>
          </div>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            This machine
          </span>
        </CommandItem>
      ) : null}
    </>
  );
}
