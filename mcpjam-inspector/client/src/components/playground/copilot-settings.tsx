import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import {
  ComparePaneSettingsPopover,
  ComparePaneSettingsSection,
} from "@/components/ui-playground/compare-pane-settings";
import type {
  AgentSessionEntry,
  AgentSessionsSnapshot,
  AgentSessionsStore,
} from "@/lib/agent-sessions/agent-sessions-store";
import type { AgentMcpServer } from "@/shared/agent-session-protocol";

const COPILOT_MODEL_PRESETS = [
  { value: "auto", label: "Auto (Copilot default)" },
  { value: "claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
  { value: "claude-opus-4.6", label: "Claude Opus 4.6" },
  { value: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
  { value: "gpt-5", label: "GPT-5" },
  { value: "gpt-5-mini", label: "GPT-5 Mini" },
] as const;

interface CopilotSettingsProps {
  store: AgentSessionsStore;
  snapshot: AgentSessionsSnapshot;
  entry: AgentSessionEntry | null;
  sessionId: string | null;
  mcpServers?: readonly AgentMcpServer[];
  onSessionStarted: (sessionId: string) => void;
  onSelectSession: (sessionId: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CopilotSettings({
  store,
  snapshot,
  entry,
  sessionId,
  mcpServers = [],
  onSessionStarted,
  onSelectSession,
  open,
  onOpenChange,
}: CopilotSettingsProps) {
  const [cwdOverride, setCwdOverride] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [customModelInput, setCustomModelInput] = useState("");

  const connected = snapshot.status.kind === "open";
  const copilot = snapshot.agents?.find((agent) => agent.id === "copilot");
  const state = entry?.view.state ?? entry?.summary?.state ?? null;
  const ended = state === "stopped" || state === "crashed";
  const active = Boolean(sessionId && state && !ended);
  const configOptions = entry?.view.config ?? [];
  const modelConfigOption = configOptions.find(
    (opt): opt is Extract<(typeof configOptions)[number], { type: "select" }> =>
      opt.type === "select" &&
      (opt.id === "model" || opt.category === "model"),
  );
  const nonModelConfigOptions = configOptions.filter(
    (opt) => opt !== modelConfigOption,
  );
  const mergedModelOptions = (() => {
    const seen = new Set<string>();
    const choices: Array<{ value: string; name: string }> = [];
    for (const choice of modelConfigOption?.options ?? []) {
      if (!seen.has(choice.value)) {
        seen.add(choice.value);
        choices.push({ value: choice.value, name: choice.name });
      }
    }
    for (const preset of COPILOT_MODEL_PRESETS) {
      if (!seen.has(preset.value)) {
        seen.add(preset.value);
        choices.push({ value: preset.value, name: preset.label });
      }
    }
    if (
      modelConfigOption?.currentValue &&
      !seen.has(modelConfigOption.currentValue)
    ) {
      choices.push({
        value: modelConfigOption.currentValue,
        name: modelConfigOption.currentValue,
      });
    }
    return choices;
  })();
  const activeModelValue = modelConfigOption?.currentValue ?? "auto";
  const modelConfigId = modelConfigOption?.id ?? "model";
  const availableCommands = entry?.view.commands ?? [];
  const savedCopilotSessions = Object.values(snapshot.sessions)
    .filter((s) => s.summary?.cli === "copilot")
    .sort(
      (a, b) =>
        (b.summary?.updatedAt ?? b.summary?.createdAt ?? 0) -
        (a.summary?.updatedAt ?? a.summary?.createdAt ?? 0),
    );

  const workingFolder =
    cwdOverride ??
    entry?.summary?.cwd ??
    snapshot.defaultWorkingDirectory ??
    "";
  const usesDefault =
    !workingFolder || workingFolder === snapshot.defaultWorkingDirectory;

  const canStart =
    connected &&
    !starting &&
    !entry?.view.turnActive &&
    state !== "starting" &&
    copilot?.installed !== false;

  const handleStart = async () => {
    const trimmed = workingFolder.trim();
    if (!/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(trimmed)) {
      setFolderError("Enter an absolute directory path on this machine.");
      return;
    }
    setFolderError(null);
    setStarting(true);
    try {
      const created = await store.createSession(
        "copilot",
        trimmed,
        mcpServers.length > 0 ? [...mcpServers] : undefined,
      );
      onSessionStarted(created.id);
    } catch (error) {
      setFolderError(
        error instanceof Error
          ? error.message
          : "Couldn't start a Copilot session.",
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <ComparePaneSettingsPopover
      label="Copilot"
      open={open}
      onOpenChange={onOpenChange}
    >
      <ComparePaneSettingsSection title="Client">
        <p className="text-sm text-foreground">Copilot · This machine</p>
        {copilot && !copilot.installed ? (
          <p className="text-xs text-destructive">
            Copilot CLI not found. Install it with{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
              {copilot.installHint}
            </code>
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Runs <code className="font-mono">copilot --acp</code> using your
            local Copilot CLI sign-in.
          </p>
        )}
      </ComparePaneSettingsSection>

      {configOptions.length > 0 || (connected && active) ? (
        <ComparePaneSettingsSection title="Session controls">
          <div className="space-y-2.5">
            {nonModelConfigOptions.map((option) => (
              <div key={option.id} className="space-y-1">
                <label
                  htmlFor={`copilot-config-${option.id}`}
                  className="block text-xs font-medium text-foreground"
                >
                  {option.name}
                </label>
                {option.type === "boolean" ? (
                  <Select
                    value={option.currentValue ? "true" : "false"}
                    onValueChange={(value) => {
                      if (sessionId) {
                        store.setConfigOption(
                          sessionId,
                          option.id,
                          value === "true",
                        );
                      }
                    }}
                    disabled={
                      !connected || !active || Boolean(entry?.view.turnActive)
                    }
                  >
                    <SelectTrigger
                      id={`copilot-config-${option.id}`}
                      className="h-8 text-xs"
                      aria-label={option.name}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="true" className="text-xs">
                        On
                      </SelectItem>
                      <SelectItem value="false" className="text-xs">
                        Off
                      </SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Select
                    value={option.currentValue}
                    onValueChange={(value) => {
                      if (sessionId) {
                        store.setConfigOption(sessionId, option.id, value);
                      }
                    }}
                    disabled={
                      !connected || !active || Boolean(entry?.view.turnActive)
                    }
                  >
                    <SelectTrigger
                      id={`copilot-config-${option.id}`}
                      className="h-8 text-xs"
                      aria-label={option.name}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {option.options.map((choice) => (
                        <SelectItem
                          key={choice.value}
                          value={choice.value}
                          className="text-xs"
                        >
                          {choice.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {option.description ? (
                  <p className="text-[11px] text-muted-foreground">
                    {option.description}
                  </p>
                ) : null}
              </div>
            ))}
            {modelConfigOption || (sessionId && active) ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="copilot-model-preset"
                  className="block text-xs font-medium text-foreground"
                >
                  {modelConfigOption?.name ?? "Model"}
                </label>
                <Select
                  value={activeModelValue}
                  onValueChange={(value) => {
                    setCustomModelInput(value === "auto" ? "" : value);
                    if (sessionId) {
                      store.setConfigOption(sessionId, modelConfigId, value);
                    }
                  }}
                  disabled={!connected || !active || Boolean(entry?.view.turnActive)}
                >
                  <SelectTrigger
                    id="copilot-model-preset"
                    className="h-8 text-xs"
                    aria-label={modelConfigOption?.name ?? "Model"}
                  >
                    <SelectValue placeholder="Choose model" />
                  </SelectTrigger>
                  <SelectContent>
                    {mergedModelOptions.map((choice) => (
                      <SelectItem
                        key={choice.value}
                        value={choice.value}
                        className="text-xs"
                      >
                        {choice.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {sessionId && active ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={customModelInput}
                      onChange={(event) =>
                        setCustomModelInput(event.target.value)
                      }
                      placeholder="Or enter model id (e.g. claude-sonnet-4.5)"
                      className="h-7 font-mono text-[11px]"
                      aria-label="Custom model id"
                      disabled={Boolean(entry?.view.turnActive)}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={
                        !customModelInput.trim() ||
                        Boolean(entry?.view.turnActive)
                      }
                      onClick={() => {
                        const next = customModelInput.trim();
                        if (next) {
                          store.setConfigOption(sessionId, modelConfigId, next);
                        }
                      }}
                    >
                      Apply
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </ComparePaneSettingsSection>
      ) : null}

      {savedCopilotSessions.length > 0 ? (
        <ComparePaneSettingsSection
          title={`Saved sessions (${savedCopilotSessions.length})`}
        >
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {savedCopilotSessions.map((saved) => {
              const id = saved.summary?.id ?? saved.view.sessionId;
              const isCurrent = id === sessionId;
              const savedState =
                saved.view.state ?? saved.summary?.state ?? "stopped";
              const label = saved.view.title || id.slice(0, 12);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectSession(id);
                    if (connected) {
                      store.follow(id, {
                        connect:
                          savedState === "stopped" || savedState === "crashed",
                      });
                    }
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded border border-border/60 bg-muted/20 px-2 py-1.5 text-left text-xs hover:bg-accent"
                  aria-current={isCurrent ? "true" : undefined}
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {label}
                  </span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {isCurrent ? `${savedState} · active` : savedState}
                  </span>
                </button>
              );
            })}
          </div>
        </ComparePaneSettingsSection>
      ) : null}

      {sessionId ? (
        <ComparePaneSettingsSection title="Current session">
          <p
            className="break-all font-mono text-xs text-muted-foreground ph-no-capture"
            data-private
          >
            {sessionId}
          </p>
        </ComparePaneSettingsSection>
      ) : null}

      <ComparePaneSettingsSection
        title={`MCP servers (${mcpServers.length})`}
      >
        {mcpServers.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No connected MCP servers selected. Connect a server in Playground to
            pass it to Copilot when starting a session.
          </p>
        ) : (
          <ul className="space-y-1 text-xs">
            {mcpServers.map((server) => (
              <li
                key={server.name}
                className="flex items-center justify-between gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1"
              >
                <span className="truncate font-medium text-foreground">
                  {server.name}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  {server.type}
                </span>
              </li>
            ))}
          </ul>
        )}
      </ComparePaneSettingsSection>

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void handleStart();
        }}
      >
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-xs font-medium text-foreground">Working folder</p>
          <p className="text-sm text-foreground">
            {usesDefault ? "MCPJam workspace" : "Custom folder"}
          </p>
          <p
            className="truncate text-xs text-muted-foreground ph-no-capture"
            data-private
            title={workingFolder}
          >
            {workingFolder || "Available after connecting"}
          </p>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              Customize working folder
            </summary>
            <div className="space-y-2 pt-3">
              <label htmlFor="copilot-cwd" className="block text-xs font-medium">
                Directory path
              </label>
              <Input
                id="copilot-cwd"
                className="h-8 font-mono text-xs ph-no-capture"
                data-private
                value={workingFolder}
                onChange={(event) => {
                  setCwdOverride(event.target.value);
                  setFolderError(null);
                }}
                placeholder="/absolute/path/to/project"
                maxLength={4096}
                disabled={starting}
                aria-invalid={Boolean(folderError)}
              />
              {snapshot.defaultWorkingDirectory ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={starting}
                  onClick={() => {
                    setCwdOverride(snapshot.defaultWorkingDirectory);
                    setFolderError(null);
                  }}
                >
                  Use MCPJam workspace
                </Button>
              ) : null}
            </div>
          </details>
          {folderError ? (
            <p className="text-xs text-destructive" role="alert">
              {folderError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" size="sm" disabled={!canStart}>
              {starting
                ? "Starting…"
                : sessionId
                  ? "Start new session"
                  : "Start session"}
            </Button>
            {sessionId && ended && connected ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => store.reconnect(sessionId)}
              >
                Reconnect
              </Button>
            ) : null}
            {sessionId && active ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => store.stop(sessionId)}
              >
                Stop
              </Button>
            ) : null}
            {connected ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => store.disconnect()}
              >
                Disconnect
              </Button>
            ) : null}
          </div>
        </div>
      </form>

      {availableCommands.length > 0 ? (
        <ComparePaneSettingsSection
          title={`Slash commands (${availableCommands.length})`}
        >
          <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border border-border/60 bg-muted/20 p-2">
            {availableCommands.slice(0, 20).map((command) => (
              <div key={command.name} className="text-[11px]">
                <span className="font-mono font-medium text-foreground">
                  /{command.name}
                </span>
                {command.hint ? (
                  <span className="ml-1 font-mono text-muted-foreground">
                    {command.hint}
                  </span>
                ) : null}
                <p className="truncate text-muted-foreground">
                  {command.description}
                </p>
              </div>
            ))}
          </div>
        </ComparePaneSettingsSection>
      ) : null}
    </ComparePaneSettingsPopover>
  );
}
