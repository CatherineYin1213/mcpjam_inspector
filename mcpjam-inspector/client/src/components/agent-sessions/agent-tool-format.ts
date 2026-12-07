/**
 * Pure formatting for agent tool calls: the `Name(argument)` headline the
 * Claude Code terminal shows, paths relative to the session folder, and a
 * line diff with unchanged runs collapsed to a little context.
 */
import { diffLines as diffTextLines } from "diff";
import type { AgentTranscriptItem } from "@/lib/agent-sessions/agent-session-view";

type ToolItem = Extract<AgentTranscriptItem, { kind: "tool" }>;

/** `path` relative to `cwd` when it lies inside it. */
export function relativeTo(path: string, cwd?: string): string {
  if (!cwd) return path;
  const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

function stringField(input: unknown, ...names: string[]): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  for (const name of names) {
    const value: unknown = Reflect.get(input, name);
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

const MAX_ARGUMENT_CHARS = 160;

function clip(text: string): string {
  const line = text.split("\n")[0] ?? "";
  const clipped =
    line.length > MAX_ARGUMENT_CHARS
      ? `${line.slice(0, MAX_ARGUMENT_CHARS)}…`
      : line;
  return text.includes("\n") && clipped === line ? `${clipped} …` : clipped;
}

/**
 * Which input field is the one worth showing, per Claude Code tool. Tools
 * not listed show the ACP title instead.
 */
const ARGUMENT_FIELDS: Record<string, string[]> = {
  Bash: ["command"],
  BashOutput: ["bash_id"],
  KillShell: ["shell_id"],
  Read: ["file_path"],
  Write: ["file_path"],
  Edit: ["file_path"],
  MultiEdit: ["file_path"],
  NotebookEdit: ["notebook_path"],
  Glob: ["pattern"],
  Grep: ["pattern"],
  WebFetch: ["url"],
  WebSearch: ["query"],
  Task: ["description"],
  Agent: ["description"],
  Skill: ["skill"],
};

const PATH_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

export function toolHeadline(
  item: ToolItem,
  cwd?: string,
): { name: string; argument?: string } {
  const toolName = item.toolName;
  if (!toolName) return { name: item.title };
  if (toolName === "TodoWrite") return { name: "Update Todos" };
  const fields = ARGUMENT_FIELDS[toolName];
  const value = fields ? stringField(item.rawInput, ...fields) : undefined;
  if (value) {
    const shown = PATH_TOOLS.has(toolName) ? relativeTo(value, cwd) : value;
    return { name: toolName, argument: clip(shown) };
  }
  // MCP tools arrive as `mcp__server__tool`.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (mcp) return { name: `${mcp[1]} · ${mcp[2]}` };
  const title = item.title && item.title !== toolName ? item.title : undefined;
  return { name: toolName, ...(title ? { argument: clip(title) } : {}) };
}

export type DiffLine =
  | { kind: "add" | "remove" | "context"; text: string }
  | { kind: "gap"; text: string };

/** Unchanged lines kept on each side of a change. */
const CONTEXT_LINES = 3;

/** A line diff of `oldText` → `newText`, long unchanged runs collapsed. */
export function diffLines(oldText: string | null, newText: string): DiffLine[] {
  const parts = diffTextLines(oldText ?? "", newText);
  const changed = parts.map((part) => Boolean(part.added || part.removed));
  const lines: DiffLine[] = [];
  parts.forEach((part, index) => {
    const texts = part.value.replace(/\n$/, "").split("\n");
    if (changed[index]) {
      const kind = part.added ? "add" : "remove";
      for (const text of texts) lines.push({ kind, text });
      return;
    }
    const keepHead = changed.slice(0, index).some(Boolean) ? CONTEXT_LINES : 0;
    const keepTail = changed.slice(index + 1).some(Boolean) ? CONTEXT_LINES : 0;
    if (texts.length <= keepHead + keepTail + 1) {
      for (const text of texts) lines.push({ kind: "context", text });
      return;
    }
    for (const text of texts.slice(0, keepHead)) {
      lines.push({ kind: "context", text });
    }
    const skipped = texts.length - keepHead - keepTail;
    lines.push({ kind: "gap", text: `… ${skipped} unchanged lines` });
    for (const text of texts.slice(texts.length - keepTail)) {
      lines.push({ kind: "context", text });
    }
  });
  return lines;
}
