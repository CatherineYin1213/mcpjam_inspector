/**
 * The settings a coding agent lets the user change mid-session, as the agent
 * reported them over ACP: Claude Code offers its model, effort, fast mode and
 * permission mode this way. Each change goes to the agent, and the agent's
 * answer (not the click) moves the control. Also shows context window use
 * and the session's cost when the agent reports them.
 */
import { Switch } from "@mcpjam/design-system/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import type { AgentConfigOption } from "@/shared/agent-session-trace";
import type { AgentUsage } from "@/lib/agent-sessions/agent-session-view";

/** `22.4k`, `1M`: token counts the way the Claude Code footer shows them. */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) {
    const millions = count / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function formatCost(cost: NonNullable<AgentUsage["cost"]>): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: cost.currency,
      maximumFractionDigits: 2,
    }).format(cost.amount);
  } catch (error) {
    // An unknown currency code: show the raw amount.
    console.debug("[agent-sessions] could not format a cost", error);
    return `${cost.amount.toFixed(2)} ${cost.currency}`;
  }
}

export function AgentUsageReadout({ usage }: { usage: AgentUsage }) {
  const percent = usage.size > 0 ? Math.round((usage.used / usage.size) * 100) : 0;
  return (
    <span
      className="shrink-0 font-mono text-[11px] text-muted-foreground"
      data-testid="agent-usage"
      title={`${usage.used.toLocaleString()} of ${usage.size.toLocaleString()} context tokens`}
    >
      {formatTokens(usage.used)}/{formatTokens(usage.size)} ({percent}%)
      {usage.cost ? ` · ${formatCost(usage.cost)}` : ""}
    </span>
  );
}

function SelectControl({
  option,
  disabled,
  onChange,
}: {
  option: Extract<AgentConfigOption, { type: "select" }>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      value={option.currentValue}
      disabled={disabled}
      onValueChange={(value) => {
        if (value !== option.currentValue) onChange(value);
      }}
    >
      <SelectTrigger
        className="h-7 w-auto max-w-44 gap-1 px-2 text-xs"
        aria-label={option.name}
        title={option.description ?? option.name}
        data-testid={`agent-config-${option.id}`}
      >
        <span className="text-muted-foreground">{option.name}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {option.options.map((entry) => (
          <SelectItem
            key={entry.value}
            value={entry.value}
            description={entry.description}
          >
            {entry.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AgentSessionControls({
  config,
  usage,
  disabled,
  onChange,
}: {
  config: AgentConfigOption[];
  usage: AgentUsage | null;
  disabled: boolean;
  onChange: (configId: string, value: string | boolean) => void;
}) {
  if (config.length === 0 && !usage) return null;
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5"
      data-testid="agent-session-controls"
    >
      {config.map((option) =>
        option.type === "select" ? (
          <SelectControl
            key={option.id}
            option={option}
            disabled={disabled}
            onChange={(value) => onChange(option.id, value)}
          />
        ) : (
          <label
            key={option.id}
            className="flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs"
            title={option.description ?? option.name}
          >
            <span className="text-muted-foreground">{option.name}</span>
            <Switch
              checked={option.currentValue}
              disabled={disabled}
              aria-label={option.name}
              onCheckedChange={(checked) => onChange(option.id, checked)}
            />
          </label>
        ),
      )}
      <span className="flex-1" />
      {usage ? <AgentUsageReadout usage={usage} /> : null}
    </div>
  );
}
