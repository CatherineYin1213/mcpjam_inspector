import { formatReplayTime, replayCallsLabel, replayStats } from "../replay-model";
import type { CompareLaneView, CompareReplay } from "./compare-replay-context";
import { shortToolName } from "./compare-replay-model";

export type LaneProgress = {
  /** What the agent is doing at the playhead, in words. */
  activity: string;
  calls: string;
};

function finishedLabel(lane: CompareLaneView, durationMs: number, isLatestPrompt: boolean): string {
  const time = formatReplayTime(durationMs);
  // A pane's status describes its newest prompt only.
  if (isLatestPrompt && lane.status === "error") return `Failed after ${time}`;
  if (isLatestPrompt && lane.status === "cancelled") return `Stopped after ${time}`;
  return `Done in ${time}`;
}

/** An agent's progress at the shared playhead; a live agent shows its latest step. */
export function laneProgress(
  lane: CompareLaneView,
  { replay, prompts, prompt }: Pick<CompareReplay, "replay" | "prompts" | "prompt">,
): LaneProgress | null {
  const { run } = lane;
  if (!run) return null;
  const playheadMs = lane.running ? run.durationMs - 1 : Math.min(replay.playheadMs, run.durationMs);
  const spans = run.spans.map((span) =>
    span.category === "tool" ? { ...span, toolName: shortToolName(span.toolName ?? span.name) } : span,
  );
  const stats = replayStats(spans, playheadMs, run.durationMs);
  const finished = playheadMs >= run.durationMs;
  return {
    activity: finished ? finishedLabel(lane, run.durationMs, prompt === prompts[0]) : stats.activity,
    calls: replayCallsLabel(stats.toolCalls),
  };
}
