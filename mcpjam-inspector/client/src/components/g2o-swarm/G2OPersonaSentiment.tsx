/**
 * Persona sentiment cards from the TNT-LLM Session flow. Each card keeps its
 * two scopes apart: the mood and tone mix come from every session's user
 * messages, the pass count from end-state verification only.
 */
import { SentimentPill } from "@/components/swarms/findings/findings-sentiment-pill";
import type { G2OFlowReport, G2OFlowTone } from "./g2o-swarm-api";

const PILL_TONE: Record<G2OFlowTone, "ok" | "muted" | "fail"> = {
  positive: "ok",
  neutral: "muted",
  negative: "fail",
};

const BAR_CLASS: Record<G2OFlowTone, string> = {
  positive: "bg-success/70",
  neutral: "bg-muted-foreground/40",
  negative: "bg-destructive/70",
};

function ToneBar({ tones, total }: { tones: Record<G2OFlowTone, number>; total: number }) {
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      {(["positive", "neutral", "negative"] as const).map((tone) =>
        tones[tone] ? (
          <div key={tone} className={BAR_CLASS[tone]} style={{ width: `${(tones[tone] / Math.max(1, total)) * 100}%` }} />
        ) : null,
      )}
    </div>
  );
}

export function G2OPersonaSentiment({ personas }: { personas: G2OFlowReport["personas"] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="g2o-persona-sentiment">
      {personas.map((p) => (
        <div key={p.personaId} className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="space-y-1.5">
            <div className="font-medium leading-snug">{p.name}</div>
            <SentimentPill sentiment={{ label: p.mood, tone: PILL_TONE[p.tone] }} />
            {p.moodReason ? <p className="text-xs text-muted-foreground">{p.moodReason}</p> : null}
          </div>
          <div className="space-y-1">
            <ToneBar tones={p.tones} total={p.sessions} />
            <div className="text-xs text-muted-foreground tabular-nums">
              Sentiment, all {p.sessions} sessions: {p.tones.positive} positive · {p.tones.neutral} neutral ·{" "}
              {p.tones.negative} negative
              {p.politenessOnly ? ` · ${p.politenessOnly} courtesy only` : ""}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <span>
              End state: <span className="font-medium">{p.passed}/{p.verified}</span> verified passed
            </span>
            {p.discordant ? (
              <span className="text-destructive">{p.discordant} disagree with end state</span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
