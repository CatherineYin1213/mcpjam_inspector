/**
 * What a server must provide to host the WorkBench fixture. Each port (Linear,
 * Jira, ...) maps the same WorkBench fields onto its own issues; see the
 * "Environment port" table in `examples/evals/g2o-bench/README.md`.
 */
import type { MCPClientManager } from "@mcpjam/sdk";
import type { WorkbenchWorld } from "../datasets/workbench.js";
import type { WbRow } from "../types.js";

/** One issue in WorkBench fields, with the owner kept as a first name. */
export type SnapRow = {
  key: string;
  task_name: string;
  owner: string;
  list_name: string;
  due_date: string | null;
  board: string | null;
};

export type Snapshot = {
  /** WorkBench id -> row, for issues that hold a fixture row. */
  rows: Map<string, SnapRow>;
  /** Issues that are not fixture rows (created during a run). */
  extra: SnapRow[];
};

export interface WorkbenchBackend {
  /** Environment id, e.g. `linear-wb`. */
  id: string;
  label: string;
  /** The product name the simulated user and the labeller see, e.g. "Linear". */
  product: string;
  /** Server id used with `MCPClientManager`. */
  serverId: string;
  /** File name of this port's id map in `data/workbench/`. */
  idMapFile: string;
  /** How WorkBench fields map onto this server, told to the agent by the user. */
  mappingText: string;
  readiness(): string[];
  createManager(): MCPClientManager;
  /**
   * Replaces the server connection with a fresh one, for servers whose MCP
   * session stops working partway through a long run. Called before each wave.
   */
  reconnect?(manager: MCPClientManager): Promise<void>;
  snapshot(manager: MCPClientManager, world: WorkbenchWorld): Promise<Snapshot>;
  /**
   * Writes fixture rows back. `current` is the row as the last snapshot saw
   * it, for servers that change status through transitions. Returns the keys
   * that failed.
   */
  restore(
    manager: MCPClientManager,
    rows: Array<{ key: string; row: WbRow; current: SnapRow | undefined }>,
  ): Promise<string[]>;
  /**
   * Removes issues a run created, or hides them from later snapshots when the
   * server cannot delete. Returns the keys left in the workspace.
   */
  discard(manager: MCPClientManager, keys: string[]): Promise<string[]>;
  /** Issue keys a successful tool call wrote to. */
  writtenKeys(toolName: string, args: unknown, output: unknown): string[];
}
