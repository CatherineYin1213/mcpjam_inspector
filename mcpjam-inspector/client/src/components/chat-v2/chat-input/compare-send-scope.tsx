import { Button } from "@mcpjam/design-system/button";

export interface CompareSendScopeProps {
  broadcast: boolean;
  onBroadcastChange: (value: boolean) => void;
  count: number;
  sendLabel: string;
  /**
   * Every agent that is on gets the message, and the bar above already shows
   * which: no toggle, and the label is for screen readers only.
   */
  fixed?: boolean;
}

export function CompareSendScope({
  broadcast,
  onBroadcastChange,
  count,
  sendLabel,
  fixed = false,
}: CompareSendScopeProps) {
  if (fixed) {
    return (
      <span className="sr-only" role="status">
        {sendLabel}
      </span>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        className={
          broadcast && count > 1
            ? "sr-only"
            : "truncate text-xs text-muted-foreground"
        }
        role="status"
      >
        {sendLabel}
      </span>
      {count > 1 ? (
        <Button
          type="button"
          size="sm"
          variant={broadcast ? "secondary" : "ghost"}
          aria-label="Send to all selected clients"
          aria-pressed={broadcast}
          onClick={() => onBroadcastChange(!broadcast)}
        >
          Send to all selected ({count})
        </Button>
      ) : null}
    </div>
  );
}
