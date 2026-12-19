/**
 * Sessions of one run: a row per session with its end-state result, judge
 * verdict and labels; a row opens the transcript, tool calls and evidence.
 * The end-state check decides pass or fail; the LLM judge reads only the
 * conversation and tool calls and is shown beside it for comparison.
 */
import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@mcpjam/design-system/badge";
import { cn } from "@mcpjam/design-system/cn";
import type { G2OSession } from "./g2o-swarm-api";
import { RunningDot } from "./g2o-run-status";

function StateBadge({ session }: { session: G2OSession }) {
  if (session.status === "queued") return <Badge variant="outline">queued</Badge>;
  if (session.status === "running") {
    return (
      <Badge className="gap-1.5 bg-success/15 text-foreground">
        <RunningDot />
        running
      </Badge>
    );
  }
  if (session.status === "errored") return <Badge className="bg-destructive/15 text-foreground">errored</Badge>;
  if (!session.verification) return <Badge variant="outline">not verified</Badge>;
  return session.verification.pass ? (
    <Badge className="bg-success/15 text-foreground">pass</Badge>
  ) : (
    <Badge className="bg-destructive/15 text-foreground">fail</Badge>
  );
}

function judgeText(session: G2OSession): string {
  if (!session.judge) return "—";
  if (session.judge.status === "error") return "error";
  return `${session.judge.verdict} (${session.judge.score.toFixed(2)})`;
}

/** True when the judge graded the session and its verdict differs from the end-state check. */
export function judgeDisagrees(session: G2OSession): boolean {
  return session.judge?.status === "graded" && !!session.verification && session.judge.passed !== session.verification.pass;
}

function Disagreement({ session }: { session: G2OSession }) {
  if (!judgeDisagrees(session) || !session.verification) return null;
  const reason = session.verification.missingOrWrong[0] ?? session.verification.collateral[0];
  return (
    <p role="status" className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm">
      {session.verification.pass
        ? "The end-state check passed, but the LLM judge failed this session. "
        : `The LLM judge passed this session, but the end-state check failed${reason ? ` (${reason})` : ""}. `}
      The end-state check decides the result.
    </p>
  );
}

function SessionDetail({ session }: { session: G2OSession }) {
  return (
    <div className="grid gap-4 border-t border-border bg-muted/30 p-4 md:grid-cols-2">
      <div className="space-y-3">
        <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Conversation</h4>
        {session.messages.map((m, i) => (
          <div
            key={i}
            className={cn(
              "whitespace-pre-wrap rounded-md border border-border p-2 text-sm",
              m.role === "user" ? "bg-card" : "bg-background",
            )}
          >
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">
              {m.role === "user" ? session.persona.name : "Agent"}
            </div>
            {m.text}
          </div>
        ))}
        {session.error ? <p className="text-sm text-destructive">{session.error}</p> : null}
      </div>
      <div className="space-y-4 text-sm">
        <Disagreement session={session} />
        <section>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            End-state check: decides pass or fail
          </h4>
          {session.verification ? (
            <ul className="list-disc space-y-1 pl-5">
              {session.verification.missingOrWrong.map((line) => (
                <li key={line}>Missing or wrong: {line}</li>
              ))}
              {session.verification.collateral.map((line) => (
                <li key={line}>Unrequested change: {line}</li>
              ))}
              {session.verification.pass ? <li>All expected changes present, nothing else changed.</li> : null}
            </ul>
          ) : (
            <p className="text-muted-foreground">Not verified.</p>
          )}
        </section>
        <section>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            LLM judge: for comparison, reads the conversation and tool calls
          </h4>
          <p>
            {session.judge?.status === "graded"
              ? `${session.judge.verdict}, score ${session.judge.score.toFixed(2)}: ${session.judge.reason}`
              : session.judge?.status === "error"
                ? `Judge failed: ${session.judge.error}`
                : "Not run."}
          </p>
        </section>
        <section>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Labels</h4>
          <p>
            Behavior: {session.signals?.behaviorTags.join(", ") || "—"} · Outcome: {session.signals?.outcome ?? "—"}
            {session.signals?.inferredOutcome ? ` (LLM read: ${session.signals.inferredOutcome})` : ""}
          </p>
          <p>
            Sentiment: {session.signals?.sentiment ?? "—"}
            {session.signals?.sentimentReason ? `: ${session.signals.sentimentReason}` : ""}
          </p>
          <p>Persona self-report: {session.selfReport ?? "—"}</p>
        </section>
        <section>
          <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Tool calls ({session.toolCalls.length})
          </h4>
          <ol className="space-y-1">
            {session.toolCalls.map((call, i) => (
              <li key={i} className="rounded border border-border bg-background p-2 font-mono text-xs">
                <span className={call.ok ? "" : "text-destructive"}>{call.name}</span>{" "}
                <span className="text-muted-foreground">{JSON.stringify(call.args).slice(0, 160)}</span>
                {call.wroteKeys.length ? <span> → wrote {call.wroteKeys.join(", ")}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

export function G2OSessionList({
  sessions,
  initialOpenId = null,
}: {
  sessions: G2OSession[];
  /** A session to open on mount, e.g. one picked from "Needs a look". */
  initialOpenId?: string | null;
}) {
  const [open, setOpen] = useState<string | null>(initialOpenId);
  if (!sessions.length) return <p className="text-sm text-muted-foreground">No sessions yet.</p>;
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th className="w-6 p-2" />
            <th className="p-2">Goal</th>
            <th className="p-2">Persona</th>
            <th className="p-2" title="Checks the server's end state against the goal. Decides pass or fail.">
              End-state check
            </th>
            <th className="p-2" title="An LLM reads the conversation and tool calls. Shown for comparison.">
              LLM judge
            </th>
            <th className="p-2">Sentiment</th>
            <th className="p-2">Self-report</th>
            <th className="p-2 text-right">Tools</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <SessionRow key={s.id} session={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SessionRow({ session, open, onToggle }: { session: G2OSession; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="cursor-pointer border-b border-border hover:bg-muted/40" onClick={onToggle}>
        <td className="p-2 text-muted-foreground">{open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
        <td className="p-2">
          <div className="font-mono text-xs">{session.goalId}</div>
          <div className="text-xs text-muted-foreground">
            {session.signals?.goal ?? session.templateId} · wave {session.wave}, trial {session.trial}
          </div>
        </td>
        <td className="p-2">
          <div>{session.persona.name}</div>
          {session.persona.role ? <div className="text-xs text-muted-foreground">as {session.persona.role}</div> : null}
        </td>
        <td className="p-2">
          <StateBadge session={session} />
        </td>
        <td className="p-2">
          {judgeText(session)}
          {judgeDisagrees(session) ? (
            <Badge variant="outline" className="ml-1 border-warning/50 text-foreground" title="The judge and the end-state check disagree.">
              disagrees
            </Badge>
          ) : null}
        </td>
        <td className="p-2">{session.signals?.sentiment ?? "—"}</td>
        <td className="p-2">{session.selfReport ?? "—"}</td>
        <td className="p-2 text-right tabular-nums">{session.toolCalls.length}</td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={8} className="p-0">
            <SessionDetail session={session} />
          </td>
        </tr>
      ) : null}
    </>
  );
}
