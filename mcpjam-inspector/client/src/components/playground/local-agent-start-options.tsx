import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import type { LocalAgentDescriptor } from "@/lib/agent-sessions/local-agents";

const AGENT_DEFAULT = "__agent_default__";

/**
 * Pick the model, effort and permissions the next session starts with. A
 * running session changes them through its own session controls instead.
 */
export function LocalAgentStartOptions({
  agent,
  choices,
  onChange,
}: {
  agent: LocalAgentDescriptor;
  choices: Readonly<Record<string, string>>;
  onChange: (id: string, value: string | null) => void;
}) {
  if (agent.startOptions.length === 0) return null;
  return (
    <div className="space-y-2.5" data-testid={`${agent.testIdPrefix}-start-options`}>
      {agent.startOptions.map((option) => {
        const agentDefault = agent.startConfig.find(
          (entry) => entry.id === option.id,
        )?.value;
        const selected = choices[option.id] ?? agentDefault;
        const controlId = `${agent.testIdPrefix}-start-${option.id}`;
        return (
          <div key={option.id} className="space-y-1">
            <label
              htmlFor={controlId}
              className="block text-xs font-medium text-foreground"
            >
              {option.name}
            </label>
            <Select
              value={typeof selected === "string" ? selected : AGENT_DEFAULT}
              onValueChange={(value) =>
                onChange(option.id, value === AGENT_DEFAULT ? null : value)
              }
            >
              <SelectTrigger
                id={controlId}
                className="h-8 text-xs"
                aria-label={option.name}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {agentDefault === undefined ? (
                  <SelectItem value={AGENT_DEFAULT} className="text-xs">
                    {agent.label} default
                  </SelectItem>
                ) : null}
                {option.choices.map((choice) => (
                  <SelectItem
                    key={choice.value}
                    value={choice.value}
                    className="text-xs"
                  >
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      })}
    </div>
  );
}
