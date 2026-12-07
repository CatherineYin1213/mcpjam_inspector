import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { Input } from "@mcpjam/design-system/input";
import {
  ComparePaneSettingsPopover,
  ComparePaneSettingsSection,
} from "@/components/ui-playground/compare-pane-settings";
import type {
  AgentSessionClient,
  AgentClientSnapshot,
} from "@/lib/agent-session-client";

export function CodexSettings({
  client,
  state,
  open,
  onOpenChange,
}: {
  client: AgentSessionClient;
  state: AgentClientSnapshot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [cwd, setCwd] = useState<string | null>(null);
  const [folderError, setFolderError] = useState(false);
  const connected = state.connection === "connected";
  const terminal =
    state.session?.state === "stopped" || state.session?.state === "crashed";
  const workingFolder =
    cwd ?? state.session?.cwd ?? state.defaultWorkingDirectory ?? "";
  const canStart =
    connected &&
    !state.pending &&
    !state.view.busy &&
    state.session?.state !== "starting";
  const codex = state.agents?.find((agent) => agent.id === "codex");
  const displayedFolder = workingFolder;
  const usesDefault =
    !displayedFolder || displayedFolder === state.defaultWorkingDirectory;
  return (
    <ComparePaneSettingsPopover
      label="Codex"
      open={open}
      onOpenChange={onOpenChange}
    >
      <ComparePaneSettingsSection title="Client">
        <p className="text-sm">Codex · This machine</p>
      </ComparePaneSettingsSection>
      <ComparePaneSettingsSection title="Model">
        <p className="text-xs text-muted-foreground">
          Uses your local Codex configuration.
        </p>
      </ComparePaneSettingsSection>
      {state.session && (
        <ComparePaneSettingsSection title="Current session">
          <p
            className="break-all font-mono text-xs text-muted-foreground ph-no-capture"
            data-private
          >
            {state.session.id}
          </p>
        </ComparePaneSettingsSection>
      )}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          const path = workingFolder.trim();
          if (!/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path)) {
            setFolderError(true);
            return;
          }
          setFolderError(false);
          client.create(path);
        }}
      >
        <div className="rounded-md border border-border p-3 space-y-2">
          <p className="text-xs font-medium">Working folder</p>
          <p className="text-sm">
            {usesDefault ? "MCPJam workspace" : "Custom folder"}
          </p>
          <p
            className="truncate text-xs text-muted-foreground ph-no-capture"
            data-private
            title={displayedFolder}
          >
            {displayedFolder || "Available after connecting"}
          </p>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              Customize working folder
            </summary>
            <div className="space-y-2 pt-3">
              <label htmlFor="codex-cwd" className="mb-1 block text-sm">
                Working folder
              </label>
              <Input
                id="codex-cwd"
                className="ph-no-capture"
                data-private
                value={workingFolder}
                onChange={(event) => {
                  setCwd(event.target.value);
                  setFolderError(false);
                }}
                placeholder="/absolute/path/to/project"
                maxLength={4096}
                disabled={Boolean(state.pending)}
                aria-invalid={folderError}
                aria-describedby={
                  folderError ? "codex-folder-error" : undefined
                }
              />
              {state.defaultWorkingDirectory && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(state.pending)}
                  onClick={() => {
                    setCwd(state.defaultWorkingDirectory);
                    setFolderError(false);
                  }}
                >
                  Use MCPJam default
                </Button>
              )}
            </div>
          </details>
        </div>
        <p className="text-xs text-muted-foreground">
          Choose a local folder. A Git repository is optional.
        </p>
        <Button
          className="w-full"
          type="submit"
          disabled={!canStart || !codex?.installed}
        >
          {state.pending === "create"
            ? "Starting…"
            : state.session
              ? "New session"
              : "Start session"}
        </Button>
      </form>
      {folderError && (
        <p id="codex-folder-error" className="text-sm text-destructive">
          Enter the absolute path of an existing folder on this machine.
        </p>
      )}
      {state.session && !terminal && (
        <p className="text-xs text-muted-foreground">
          New session starts a separate conversation. The current conversation
          and its files are kept.
        </p>
      )}
      {!state.session && (
        <p className="text-xs text-muted-foreground">
          Uses your local Codex login and configuration. Sign in with{" "}
          <code>codex login</code> before starting.
        </p>
      )}
      {codex && !codex.installed && (
        <p className="text-sm">
          Codex adapter is not installed. Run <code>{codex.installHint}</code>{" "}
          in your terminal, then reconnect.
        </p>
      )}
      {state.session && !terminal && (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button
            variant="outline"
            size="sm"
            disabled={!connected || Boolean(state.pending)}
            onClick={() => client.control("stop")}
          >
            Disconnect
          </Button>
        </div>
      )}
    </ComparePaneSettingsPopover>
  );
}
