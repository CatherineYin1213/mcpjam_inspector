import type { SessionRecord } from "./types.js";

/** Use the same populations as the end-state and judge headline rates. */
export function goalCounts(sessions: readonly SessionRecord[]) {
  const verified = sessions.filter((s) => s.verification);
  const judged = verified.filter((s) => s.judge?.status === "graded");
  return {
    verified: verified.length,
    statePassed: verified.filter((s) => s.verification?.pass).length,
    judged: judged.length,
    judgePassed: judged.filter(
      (s) => s.judge?.status === "graded" && s.judge.passed,
    ).length,
    judgeErrors: sessions.filter((s) => s.judge?.status === "error").length,
  };
}
