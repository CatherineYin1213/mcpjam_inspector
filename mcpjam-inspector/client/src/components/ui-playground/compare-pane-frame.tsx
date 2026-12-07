import type { ReactNode } from "react";
import { cn } from "@mcpjam/design-system/cn";

/** Shared outer frame for a Playground Compare pane. */
export function ComparePaneFrame({
  className,
  role,
  "aria-label": ariaLabel,
  children,
}: {
  className?: string;
  role?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-border/60 bg-card text-card-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Shared header strip for a Compare pane (logo, title, and right-aligned actions). */
export function ComparePaneHeader({
  label,
  logoSrc,
  className,
  actions,
}: {
  label: string;
  logoSrc?: string;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {logoSrc ? (
          <img
            src={logoSrc}
            alt=""
            aria-hidden
            className="size-4 shrink-0 object-contain"
          />
        ) : null}
        <span className="truncate text-xs font-semibold">{label}</span>
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      ) : null}
    </div>
  );
}
