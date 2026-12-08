import type {
  AgentCliId,
  AgentInitialConfig,
} from "@/shared/agent-session-protocol";

/**
 * A local coding agent that can take a pane in the Playground's Compare grid.
 * Everything agent-specific the pane, settings and selection need lives here,
 * so adding an agent is one entry.
 */
export interface LocalAgentDescriptor {
  cli: AgentCliId;
  /** Compare pane id. */
  laneId: string;
  /** Name shown in the client list and the pane header. */
  label: string;
  /** What the pane's model line says. */
  modelName: string;
  /** Prefix of the pane's test ids and form control ids. */
  testIdPrefix: string;
  /** localStorage key of the per-project "this agent is selected" flag. */
  selectionStorageKey: string;
  /** Host name the client list looks the logo up by. */
  hostLogoName: string;
  /** Public image paths for the light and dark themes. */
  logo: { light: string; dark: string };
  /** Models the settings menu offers when the agent does not list its own. */
  modelPresets: readonly { value: string; label: string }[];
  /** Placeholder for the custom model field. */
  modelPlaceholder: string;
  /** Settings applied when the pane starts a session. */
  startConfig: readonly AgentInitialConfig[];
  /** How the agent is run and signed in, for the settings menu. */
  runsAs: string;
  signIn: string;
}

export const COPILOT_AGENT: LocalAgentDescriptor = {
  cli: "copilot",
  laneId: "local:copilot",
  label: "Copilot",
  modelName: "Copilot CLI (ACP)",
  testIdPrefix: "copilot",
  hostLogoName: "Copilot CLI",
  selectionStorageKey: "mcpjam-local-copilot-selection",
  logo: {
    light: "/github_copilot_logo_light.png",
    dark: "/github_copilot_logo_dark.png",
  },
  modelPresets: [
    { value: "auto", label: "Auto (Copilot default)" },
    { value: "claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
    { value: "claude-opus-4.6", label: "Claude Opus 4.6" },
    { value: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
    { value: "gpt-5", label: "GPT-5" },
    { value: "gpt-5-mini", label: "GPT-5 Mini" },
  ],
  modelPlaceholder: "Or enter model id (e.g. claude-sonnet-4.5)",
  startConfig: [],
  runsAs: "copilot --acp",
  signIn: "your local Copilot CLI sign-in",
};

export const CLAUDE_AGENT: LocalAgentDescriptor = {
  cli: "claude-code",
  laneId: "local:claude-code",
  label: "Claude Code",
  modelName: "Claude Code (ACP)",
  testIdPrefix: "claude",
  hostLogoName: "Claude Code",
  selectionStorageKey: "mcpjam-local-claude-code-selection",
  logo: { light: "/claude_code_logo.png", dark: "/claude_code_logo.png" },
  // The adapter lists its own models, so there is nothing to add.
  modelPresets: [],
  modelPlaceholder: "Or enter a model id (e.g. claude-haiku-5-5)",
  // Compare runs are unattended, so permissions are not asked for.
  startConfig: [{ id: "mode", value: "bypassPermissions" }],
  runsAs: "claude-agent-acp",
  signIn: "your local Claude Code login",
};

/** Agents that can take a Compare pane, in the order they are offered. */
export const LOCAL_AGENTS: readonly LocalAgentDescriptor[] = [
  COPILOT_AGENT,
  CLAUDE_AGENT,
];

export function localAgentLogo(
  agent: LocalAgentDescriptor,
  themeMode: "light" | "dark",
): string {
  return themeMode === "dark" ? agent.logo.dark : agent.logo.light;
}
