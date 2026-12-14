/**
 * Live model selector for a local ACP coding agent (Copilot, Codex, Claude
 * Code, ...) inside EvalTargetMatrix. Queries `/api/mcp/local-evals/hosts/:cli/models`
 * (cached server-side from the CLI's real ACP `configOptions`) and renders the
 * same Select dropdown Playground uses, falling back to a text input when the
 * CLI does not report a model list.
 */
import { Loader2 } from "lucide-react";
import { Input } from "@mcpjam/design-system/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { useG2OQuery } from "@/components/g2o-swarm/use-g2o-query";
import { fetchLocalEvalHostModels } from "./local-evals-api";

const HOST_DEFAULT_SENTINEL = "__host_default__";

const loadHostModels = (key: string, signal: AbortSignal) =>
  fetchLocalEvalHostModels(key.slice("local-host-models:".length), signal);

export function LocalAgentModelPicker({
  agentId,
  agentLabel,
  value,
  disabled = false,
  onChange,
}: {
  agentId: string;
  agentLabel: string;
  value: string;
  disabled?: boolean;
  onChange: (model: string) => void;
}) {
  const query = useG2OQuery(`local-host-models:${agentId}`, loadHostModels);
  const options = query.data?.options ?? [];
  const currentDefault = query.data?.currentValue ?? null;

  if (query.loading && !query.data) {
    return (
      <div
        className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2.5 text-xs text-muted-foreground"
        data-testid={`local-model-loading-${agentId}`}
      >
        <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
        <span className="truncate">
          {value ? `${value} (loading models...)` : "Loading models..."}
        </span>
      </div>
    );
  }

  if (options.length === 0) {
    return (
      <Input
        value={value}
        placeholder="Host default model"
        aria-label={`${agentLabel} model override`}
        disabled={disabled}
        className="h-8 text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  const trimmed = value.trim();
  const selectValue = trimmed || HOST_DEFAULT_SENTINEL;
  const hasSavedCustom =
    Boolean(trimmed) && !options.some((entry) => entry.value === trimmed);
  const defaultOptionLabel = currentDefault
    ? `Host default · ${
        options.find((entry) => entry.value === currentDefault)?.name ??
        currentDefault
      }`
    : "Host default";

  return (
    <Select
      value={selectValue}
      disabled={disabled}
      onValueChange={(next) =>
        onChange(next === HOST_DEFAULT_SENTINEL ? "" : next)
      }
    >
      <SelectTrigger
        className="h-8 w-full text-xs"
        aria-label={`${agentLabel} model`}
        data-testid={`local-model-select-${agentId}`}
      >
        <SelectValue placeholder={defaultOptionLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={HOST_DEFAULT_SENTINEL}>
          {defaultOptionLabel}
        </SelectItem>
        {hasSavedCustom ? (
          <SelectItem value={trimmed}>{trimmed}</SelectItem>
        ) : null}
        {options.map((entry) => (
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
