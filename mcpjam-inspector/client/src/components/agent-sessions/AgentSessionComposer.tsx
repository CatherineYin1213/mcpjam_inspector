/**
 * The prompt box for a local coding-agent session, with the two Claude Code
 * terminal habits that matter most: typing `/` lists the agent's slash
 * commands (arrow keys and Tab or Enter to pick one), and Shift+Tab cycles
 * the permission mode. The current mode is shown under the box.
 */
import { useState } from "react";
import { Button } from "@mcpjam/design-system/button";
import { cn } from "@mcpjam/design-system/cn";
import { Textarea } from "@mcpjam/design-system/textarea";
import type { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import {
  matchingCommands,
  modeOption,
  nextModeValue,
  type AgentSessionView,
} from "@/lib/agent-sessions/agent-session-view";
import type { AgentSessionState } from "@/shared/agent-session-trace";

const MAX_MENU_ITEMS = 8;

export function AgentSessionComposer({
  store,
  view,
  state,
}: {
  store: AgentSessionsStore;
  view: AgentSessionView;
  state: AgentSessionState;
}) {
  const [text, setText] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const ended = state === "stopped" || state === "crashed";
  const canSend = !ended && state !== "starting" && !view.turnActive;
  const mode = modeOption(view);
  const modeName = mode?.options.find(
    (entry) => entry.value === mode.currentValue,
  )?.name;
  const matches = menuDismissed
    ? []
    : matchingCommands(view.commands, text).slice(0, MAX_MENU_ITEMS);
  const active = Math.min(highlight, Math.max(matches.length - 1, 0));

  if (ended) return null;

  const send = () => {
    const prompt = text.trim();
    if (!prompt || !canSend) return;
    store.prompt(view.sessionId, prompt);
    setText("");
  };

  const pick = (name: string) => {
    setText(`/${name} `);
    setHighlight(0);
  };

  const cycleMode = () => {
    if (!mode || state === "starting") return;
    const next = nextModeValue(mode);
    if (next) store.setConfigOption(view.sessionId, mode.id, next);
  };

  return (
    <div className="relative shrink-0 space-y-1.5 border-t px-3 py-2">
      {matches.length > 0 ? (
        <ul
          role="listbox"
          aria-label="Slash commands"
          data-testid="agent-command-menu"
          className="absolute inset-x-3 bottom-full mb-1 max-h-64 overflow-y-auto rounded-md border bg-popover py-1 text-xs shadow-md"
        >
          {matches.map((command, index) => (
            <li
              key={command.name}
              role="option"
              aria-selected={index === active}
              className={cn(
                "flex cursor-pointer gap-2 px-2 py-1",
                index === active && "bg-accent text-accent-foreground",
              )}
              onMouseDown={(event) => {
                // Keep focus in the textarea.
                event.preventDefault();
                pick(command.name);
              }}
            >
              <span className="shrink-0 font-mono">/{command.name}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {command.hint ? `${command.hint} · ` : ""}
                {command.description}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Textarea
        value={text}
        rows={3}
        placeholder={
          state === "starting"
            ? "Waiting for the agent to start…"
            : view.commands.length > 0
              ? "Ask the agent, or type / for commands"
              : "Ask the agent"
        }
        aria-label="Prompt"
        onChange={(event) => {
          setText(event.target.value);
          setHighlight(0);
          setMenuDismissed(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Tab" && event.shiftKey && mode) {
            event.preventDefault();
            cycleMode();
            return;
          }
          if (matches.length > 0) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setHighlight((active + step + matches.length) % matches.length);
              return;
            }
            if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
              const choice = matches[active];
              // A command typed in full sends on Enter like any prompt.
              if (event.key === "Tab" || `/${choice.name}` !== text) {
                event.preventDefault();
                pick(choice.name);
                return;
              }
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setMenuDismissed(true);
              return;
            }
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            send();
          }
        }}
      />
      <div className="flex items-center gap-2">
        {mode && modeName ? (
          <button
            type="button"
            className="min-w-0 truncate text-left font-mono text-[11px] text-muted-foreground hover:text-foreground"
            onClick={cycleMode}
            disabled={state === "starting"}
            data-testid="agent-mode-indicator"
            title="Change the permission mode (Shift+Tab)"
          >
            ⏵⏵ {modeName.toLowerCase()} mode (shift+tab to cycle)
          </button>
        ) : null}
        <span className="flex-1" />
        {view.turnActive ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => store.cancel(view.sessionId)}
          >
            Cancel turn
          </Button>
        ) : null}
        <Button size="sm" onClick={send} disabled={!canSend || !text.trim()}>
          Send
        </Button>
      </div>
    </div>
  );
}
