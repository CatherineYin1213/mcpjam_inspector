import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ComparePaneCloseButton } from "./compare-pane-close";
import { ComparePaneDragHandle } from "./compare-pane-drag";

/** Shared presentation for model clients and agent sessions. */
export function ComparePaneFrame({
  className,
  ...props
}: ComponentProps<"div">) {
  return (
    <div
      data-slot="compare-pane"
      {...props}
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border/60 bg-background text-foreground",
        className,
      )}
    />
  );
}

export function ComparePaneHeader({
  label,
  model,
  logoSrc,
  actions,
  className,
}: {
  label: string;
  /** The model the pane runs, in small muted type after its name. */
  model?: string;
  logoSrc?: string | null;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-testid="compare-card-identity"
      data-slot="compare-pane-header"
      data-mcpjam-chrome=""
      className={cn(
        "@container/pane-header flex shrink-0 items-center gap-2.5 border-b border-border/60 px-3 py-1.5",
        // In a narrow pane the status gives way before the buttons do.
        "[&>[data-slot=badge]]:min-w-0 [&>[data-slot=badge]]:shrink",
        className,
      )}
    >
      <ComparePaneDragHandle label={label} />
      {logoSrc ? (
        <img src={logoSrc} alt="" className="size-6 shrink-0 object-contain" />
      ) : (
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-[10px] font-semibold uppercase text-muted-foreground"
        >
          {label.slice(0, 2)}
        </span>
      )}
      <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <h2 className="min-w-0 shrink-0 truncate text-sm font-semibold leading-tight">
          {label}
        </h2>
        {model ? (
          <span
            data-testid="compare-pane-model"
            data-slot="compare-pane-model"
            className="min-w-0 truncate text-[11px] text-muted-foreground"
          >
            {model}
          </span>
        ) : null}
      </div>
      {actions}
      <ComparePaneCloseButton label={label} />
    </div>
  );
}

/** The bar along a pane's bottom edge: settings at the left, Replay at the right. */
export function ComparePaneFooter({
  start,
  end,
}: {
  start?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div
      data-testid="compare-pane-footer"
      data-slot="compare-pane-footer"
      data-mcpjam-chrome=""
      className="flex shrink-0 items-center justify-between gap-1 border-t border-border/60 px-3 py-1"
    >
      <div className="flex min-w-0 items-center gap-1">{start}</div>
      <div className="flex shrink-0 items-center gap-1">{end}</div>
    </div>
  );
}
