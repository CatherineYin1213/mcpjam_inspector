import { useMemo, useState, type ComponentProps } from "react";
import { Play } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@mcpjam/design-system/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@mcpjam/design-system/select";
import { cn } from "@/lib/utils";
import type { EvalTraceSpan } from "@/shared/eval-trace";
import { TraceViewer } from "../trace-viewer";
import type { TraceEnvelope } from "../trace-viewer-adapter";
import { promptReplayTrace, replayPrompts, type ReplayPrompt } from "./prompt-replay";

type TraceViewerProps = ComponentProps<typeof TraceViewer>;

const LEGEND: { label: string; barClassName: string; shows: (span: EvalTraceSpan) => boolean }[] = [
  { label: "Agent", barClassName: "trace-waterfall-bar-llm", shows: (span) => span.category === "llm" },
  { label: "Tool call", barClassName: "trace-waterfall-bar-tool", shows: (span) => span.category === "tool" },
  {
    label: "Setup",
    barClassName: "trace-waterfall-bar-step",
    shows: (span) => span.category === "connection" || span.category === "discovery",
  },
  {
    label: "Error",
    barClassName: "trace-waterfall-bar-error",
    shows: (span) => span.category === "error" || span.status === "error",
  },
];

function promptLabel(prompt: ReplayPrompt): string {
  return prompt.text ? `Prompt ${prompt.number}: ${prompt.text}` : `Prompt ${prompt.number}`;
}

/**
 * Opens one agent's run in a large view with replay. A compare pane is too
 * narrow for the replay controls, so they live here, one agent at a time.
 */
export function TraceReplayButton({
  label,
  logoSrc,
  model,
  trace,
  viewerProps,
}: {
  /** The agent or model whose run this is. */
  label: string;
  logoSrc?: string | null;
  /** The model it ran, in small muted type after the name. */
  model?: string;
  trace: TraceEnvelope;
  /** The pane's own viewer settings; the dialog sets the view and replay. */
  viewerProps: Omit<TraceViewerProps, "trace" | "traceStartedAtMs" | "traceEndedAtMs">;
}) {
  const [open, setOpen] = useState(false);
  const prompts = useMemo(() => replayPrompts(trace), [trace]);
  const [chosenIndex, setChosenIndex] = useState<number | null>(null);
  const prompt = prompts.find((candidate) => candidate.promptIndex === chosenIndex) ?? prompts[0];
  const promptTrace = useMemo(
    () => (prompt ? promptReplayTrace(trace, prompt.promptIndex) : null),
    [trace, prompt],
  );
  if (!prompt || !promptTrace) return null;
  const legend = LEGEND.filter((entry) => promptTrace.spans?.some(entry.shows));

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 px-2 text-xs"
        title={`Replay ${label}'s run`}
        onClick={() => setOpen(true)}
      >
        <Play className="size-3" aria-hidden />
        Replay
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[min(46rem,calc(100dvh-4rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(73rem,calc(100vw-4rem))]">
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-4 py-3 pr-12">
            <div className="flex min-w-0 items-center gap-2">
              {logoSrc ? <img src={logoSrc} alt="" className="size-5 shrink-0 object-contain" /> : null}
              <DialogTitle className="shrink-0 pb-0 text-base">
                {label} <span className="sr-only">replay</span>
              </DialogTitle>
              {model ? <span className="min-w-0 truncate text-xs text-muted-foreground">{model}</span> : null}
            </div>
            <DialogDescription className="sr-only">
              Replays one prompt of {label}'s run. Pick a step to see its input and output.
            </DialogDescription>
            {prompts.length > 1 ? (
              <Select
                value={String(prompt.promptIndex)}
                onValueChange={(value) => setChosenIndex(Number(value))}
              >
                <SelectTrigger aria-label="Prompt to replay" size="sm" className="h-7 max-w-80 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {prompts.map((candidate) => (
                    <SelectItem key={candidate.promptIndex} value={String(candidate.promptIndex)} className="max-w-96 text-xs">
                      <span className="truncate">{promptLabel(candidate)}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <ul aria-label="Bar colors" className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
              {legend.map(({ label: name, barClassName }) => (
                <li key={name} className="flex items-center gap-1.5 whitespace-nowrap">
                  <span aria-hidden className={cn("h-2 w-2.5 rounded-sm", barClassName)} />
                  {name}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex min-h-0 flex-1 flex-col p-3">
            <TraceViewer
              key={prompt.promptIndex}
              {...viewerProps}
              trace={promptTrace}
              traceStartedAtMs={promptTrace.traceStartedAtMs ?? null}
              traceEndedAtMs={promptTrace.traceEndedAtMs ?? null}
              forcedViewMode="timeline"
              hideToolbar
              fillContent
              traceReplay="autoplay"
              traceDetailPlacement="auto"
              traceDetailOnDemand
              onRevealNavigateToChat={(selection) => {
                setOpen(false);
                viewerProps.onRevealNavigateToChat?.(selection);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
