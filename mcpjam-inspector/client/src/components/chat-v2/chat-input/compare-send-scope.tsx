import { X } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";

/** An agent the next message goes to, with a way to turn it off. */
export interface CompareSendRecipient {
  id: string;
  label: string;
  onRemove: () => void;
}

export interface CompareSendScopeProps {
  broadcast: boolean;
  onBroadcastChange: (value: boolean) => void;
  count: number;
  sendLabel: string;
  /** Set when every agent that is on gets the message: list them, no toggle. */
  recipients?: readonly CompareSendRecipient[];
}

export function CompareSendScope({
  broadcast,
  onBroadcastChange,
  count,
  sendLabel,
  recipients,
}: CompareSendScopeProps) {
  if (recipients) {
    return (
      <div
        data-slot="compare-send-recipients"
        className="flex min-w-0 flex-wrap items-center gap-1"
      >
        <span className="text-xs text-muted-foreground">Sends to</span>
        {recipients.map((recipient) => (
          <span
            key={recipient.id}
            className="inline-flex h-6 items-center gap-0.5 rounded-md border border-primary bg-accent pl-2 text-xs font-medium text-accent-foreground"
          >
            {recipient.label}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6 shrink-0"
              aria-label={`Turn off ${recipient.label}`}
              title={`Turn off ${recipient.label}`}
              onClick={recipient.onRemove}
            >
              <X className="size-3" />
            </Button>
          </span>
        ))}
        <span className="sr-only" role="status">
          {sendLabel}
        </span>
      </div>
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
