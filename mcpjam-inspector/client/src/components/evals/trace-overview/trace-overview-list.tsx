import { useMemo } from "react";
import { CircleAlert, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TraceEnvelope } from "../trace-viewer-adapter";
import { formatDuration } from "../trace-duration";
import { overviewSummary, traceOverview, type OverviewRow } from "./trace-overview-model";

function OverviewRowItem({ row }: { row: OverviewRow }) {
  return (
    <li data-testid="trace-overview-row" className="flex flex-col gap-1.5 border-b border-border/60 px-3 py-2 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        {row.failed ? (
          <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : (
          <Wrench className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate" title={row.name}>
          {row.name}
        </span>
        {row.failed ? <span className="shrink-0 text-[11px] text-destructive">failed</span> : null}
        <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums">
          {formatDuration(row.durationMs)}
        </span>
      </div>
      <div aria-hidden className="relative ml-[22px] h-[3px] bg-muted">
        <span
          className={cn(
            "absolute top-0 h-full min-w-[3px]",
            row.failed ? "trace-waterfall-bar-error" : "trace-waterfall-bar-tool",
          )}
          style={{ left: `${row.start * 100}%`, width: `${row.width * 100}%` }}
        />
      </div>
    </li>
  );
}

/**
 * A narrow pane's trace: each prompt's summary, then its tool calls in order,
 * one row each. The replay view has the rest.
 */
export function TraceOverviewList({ trace }: { trace: TraceEnvelope }) {
  const prompts = useMemo(() => traceOverview(trace), [trace]);
  return (
    <div data-testid="trace-overview" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      {prompts.map((prompt) => {
        const title = prompt.text ?? `Prompt ${prompt.number}`;
        return (
          <section key={prompt.promptIndex} aria-label={title} className="border border-border/60 bg-card">
            <div className="flex flex-col gap-1.5 px-3 py-2.5">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={title}>
                  {title}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums">{formatDuration(prompt.durationMs)}</span>
              </div>
              <span className="text-xs text-muted-foreground" data-testid="trace-overview-summary">
                {overviewSummary(prompt)}
              </span>
              <span aria-hidden className="trace-waterfall-bar-llm h-1" />
            </div>
            {prompt.rows.length ? (
              <ul className="border-t border-border/60">
                {prompt.rows.map((row) => (
                  <OverviewRowItem key={row.key} row={row} />
                ))}
              </ul>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
