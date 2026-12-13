import { Fragment, useState } from "react";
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
  installed?: boolean;
  installHint?: string;
  installUrl?: string;
  detectionError?: string | null;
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
  search,
  localAgents = [],
  limitReached,
  modalThemeMode,
  requestPopoverStayOpen,
}: {
  localAgents?: readonly LocalAgentListEntry[];
  limitReached: boolean;
  modalThemeMode?: HostThemeMode | null;
  requestPopoverStayOpen: () => void;
  search: string;
}) {
  const [help, setHelp] = useState<{ id: string; search: string } | null>(null);
  if (help && help.search !== search) setHelp(null);
  return (
    <>
      {localAgents.map((agent) => (
        <Fragment key={agent.id}>
          <CommandItem
            value={`${agent.label} ${agent.logoName} local acp`}
            disabled={!agent.selected && limitReached && agent.installed !== false}
            onSelect={() => {
              requestPopoverStayOpen();
              if (agent.installed !== true) {
                if (agent.selected) agent.onSelectedChange(false);
                setHelp({ id: agent.id, search });
                return;
              }
              setHelp(null);
              agent.onSelectedChange(!agent.selected);
            }}
            className={cn("flex items-center justify-between gap-2 px-2.5 py-2 text-xs", agent.installed !== true && "text-muted-foreground opacity-60")}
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
              {agent.installed === false ? "Not installed" : agent.installed === true ? "This machine" : agent.detectionError ? "Check failed" : "Checking…"}
            </span>
          </CommandItem>
          {help?.id === agent.id && agent.installed !== true ? (
            <div role="status" className="px-3 py-2 text-xs text-muted-foreground">
              {agent.installed === false ? (
                <>
                  <p>{agent.label} isn't installed. {agent.installHint}</p>
                  <a href={agent.installUrl} target="_blank" rel="noopener noreferrer" className="underline">Visit the {agent.label} installation guide</a>
                </>
              ) : <p>{agent.detectionError ?? "Checking installed clients. Try selecting again when the check finishes."}</p>}
            </div>
          ) : null}
        </Fragment>
      ))}
    </>
  );
}
