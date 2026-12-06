/**
 * Start a local coding-agent session: pick an installed agent CLI and the
 * directory it works in. The agent runs on this machine as the user, with the
 * user's own CLI login, so the directory is a real path on this machine.
 */
import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { FieldError } from "@mcpjam/design-system/field-error";
import { Input } from "@mcpjam/design-system/input";
import { Label } from "@mcpjam/design-system/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import type {
  AgentAvailability,
  AgentCliId,
} from "@/shared/agent-session-protocol";

const CWD_KEY = "mcpjam-agent-session-cwd-v1";

function readSavedCwd(): string {
  try {
    return localStorage.getItem(CWD_KEY) ?? "";
  } catch (error) {
    // Storage disabled: the field starts empty.
    console.debug("[agent-sessions] could not read the last directory", error);
    return "";
  }
}

function saveCwd(cwd: string): void {
  try {
    localStorage.setItem(CWD_KEY, cwd);
  } catch (error) {
    // Storage disabled or full: the field starts empty next time.
    console.debug("[agent-sessions] could not save the directory", error);
  }
}

export function AgentSessionStartForm({
  agents,
  onStart,
  onCancel,
}: {
  agents: AgentAvailability[] | null;
  onStart: (cli: AgentCliId, cwd: string) => Promise<void>;
  /** Shown when there is a session to go back to. */
  onCancel?: () => void;
}) {
  const installed = agents?.filter((agent) => agent.installed) ?? [];
  const [cli, setCli] = useState<AgentCliId | "">("");
  const [cwd, setCwd] = useState(readSavedCwd);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const selected = cli || installed[0]?.id || "";
  const selectedAgent = agents?.find((agent) => agent.id === selected);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const directory = cwd.trim();
    if (!selected) return;
    if (!directory.startsWith("/")) {
      setError(
        "Enter the full path of a folder on this machine, starting with /.",
      );
      return;
    }
    setError(null);
    setStarting(true);
    try {
      saveCwd(directory);
      await onStart(selected, directory);
    } catch (startError) {
      setError(
        startError instanceof Error
          ? startError.message
          : "Couldn't start the agent. Check the server log.",
      );
    } finally {
      setStarting(false);
    }
  };

  if (agents === null) {
    return (
      <p className="text-xs text-muted-foreground">Looking for agent CLIs…</p>
    );
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="space-y-1.5">
        <Label htmlFor="agent-session-cli">Agent</Label>
        <Select
          value={selected}
          onValueChange={(value) => {
            const match = agents.find((agent) => agent.id === value);
            if (match) setCli(match.id);
          }}
        >
          <SelectTrigger id="agent-session-cli" className="w-full">
            <SelectValue placeholder="No agent CLI installed" />
          </SelectTrigger>
          <SelectContent>
            {agents.map((agent) => (
              <SelectItem
                key={agent.id}
                value={agent.id}
                disabled={!agent.installed}
              >
                {agent.installed
                  ? agent.displayName
                  : `${agent.displayName} (not installed)`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {installed.length === 0 ? (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              No agent CLI was found on this machine's PATH. Install one, then
              reconnect:
            </p>
            <ul className="space-y-0.5 font-mono text-[11px]">
              {agents.map((agent) => (
                <li key={agent.id}>{agent.installHint}</li>
              ))}
            </ul>
          </div>
        ) : selectedAgent && !selectedAgent.installed ? (
          <p className="font-mono text-[11px] text-muted-foreground">
            {selectedAgent.installHint}
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label
          htmlFor="agent-session-cwd"
          className={error ? "text-destructive" : undefined}
        >
          Folder
        </Label>
        <Input
          id="agent-session-cwd"
          value={cwd}
          placeholder="/Users/you/code/project"
          onChange={(event) => setCwd(event.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "agent-session-cwd-error" : undefined}
          className="font-mono text-xs"
        />
        {error ? (
          <FieldError id="agent-session-cwd-error">{error}</FieldError>
        ) : null}
        <p className="text-xs text-muted-foreground">
          The agent runs on this machine as you, in this folder, with your own
          CLI login. Its permission requests show up here.
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!selected || starting}>
          {starting ? "Starting…" : "Start session"}
        </Button>
        {onCancel ? (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Back
          </Button>
        ) : null}
      </div>
    </form>
  );
}
