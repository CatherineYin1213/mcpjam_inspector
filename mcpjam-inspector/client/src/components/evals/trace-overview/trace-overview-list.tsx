import { useMemo } from "react";
import { CircleAlert, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TraceEnvelope } from "../trace-viewer-adapter";
import { formatDuration } from "../trace-duration";
import { overviewSummary, traceOverview, type OverviewRow } from "./trace-overview-model";

function CallTrack({ row }: { row: OverviewRow }) {
  return (
    <div aria-hidden className="relative ml-[22px] h-[3px] bg-muted">
      {row.calls.map((call, index) => (
        <span
          key={index}
          className={cn(
            "absolute top-0 h-full min-w-[3px]",
            call.failed ? "trace-waterfall-bar-error" : "trace-waterfall-bar-tool",
          )}
          style={{ left: `${call.start * 100}%`, width: `${call.width * 100}%` }}
        />
      ))}
    </div>
  );
}

function OverviewRowItem({ row }: { row: OverviewRow }) {
  const count = row.calls.length;
  return (
    <li data-testid="trace-overview-row" className="flex flex-col gap-1.5 border-b border-border/60 px-3 py-2 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        {row.failedCount ? (
          <CircleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : (
          <Wrench className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate" title={row.name}>
          {row.name}
        </span>
        {count > 1 ? (
          <span
            className="shrink-0 rounded-sm border border-border/60 px-1 font-mono text-[11px] text-muted-foreground"
            aria-label={`${count} calls`}
          >
            ×{count}
          </span>
        ) : null}
        {row.failedCount ? (
          <span className="shrink-0 text-[11px] text-destructive">{row.failedCount} failed</span>
        ) : null}
        <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums">
          {formatDuration(row.durationMs)}
        </span>
      </div>
      <CallTrack row={row} />
    </li>
  );
}

/**
 * A narrow pane's trace: each prompt's summary, then its tool calls in order,
 * back-to-back calls of one tool on one row. The replay view has the rest.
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
