import { Progress } from "@mcpjam/design-system/progress";
import type { AgentSessionView } from "@/lib/agent-sessions/agent-session-view";

type View = Pick<AgentSessionView, "usage" | "lastTurnUsage" | "usageTotals">;

export function formatCompactTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function formatCost(cost: { amount: number; currency: string }): string {
  const symbol = cost.currency === "USD" ? "$" : `${cost.currency} `;
  return `${symbol}${cost.amount.toFixed(cost.amount < 1 ? 3 : 2)}`;
}

/** `five_hour` reads as "5-hour"; unknown names pass through. */
export function quotaWindowLabel(name: string): string {
  const match = /^(five|seven|\d+)_(hour|day)$/.exec(name);
  if (!match) return name.replace(/_/g, " ");
  const count = { five: "5", seven: "7" }[match[1] ?? ""] ?? match[1];
  return `${count}-${match[2]}`;
}

function formatReset(resetsAtSeconds: number, nowMs: number): string {
  const minutes = Math.max(0, Math.round((resetsAtSeconds * 1000 - nowMs) / 60_000));
  if (minutes < 60) return `resets in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `resets in ${hours} h` : `resets in ${Math.round(hours / 24)} d`;
}

/** The short facts the pane header shows, in order. */
export function localAgentUsageDetails(view: View | null): string[] {
  const usage = view?.usage;
  const details: string[] = [];
  if (usage) {
    const pct = usage.size > 0 ? Math.round((usage.used / usage.size) * 100) : 0;
    const context = `${formatCompactTokens(usage.used)}/${formatCompactTokens(usage.size)} (${pct}%)`;
    details.push(usage.cost ? `${context} · ${formatCost(usage.cost)}` : context);
  } else if (view?.lastTurnUsage?.totalTokens !== undefined) {
    details.push(`${formatCompactTokens(view.lastTurnUsage.totalTokens)} tok`);
  }
  const windows = usage?.rateLimit?.windows ?? [];
  if (windows.length > 0) {
    details.push(
      windows
        .map(
          (window) =>
            `${quotaWindowLabel(window.name)} ${Math.round(window.utilization * 100)}%`,
        )
        .join(" · "),
    );
  }
  return details;
}

function formatLastTurn(last: View["lastTurnUsage"]): string {
  if (!last) return "";
  const parts: string[] = [];
  if (last.inputTokens !== undefined) {
    parts.push(`${formatCompactTokens(last.inputTokens)} in`);
  }
  if (last.outputTokens !== undefined) {
    parts.push(`${formatCompactTokens(last.outputTokens)} out`);
  }
  if (!parts.length && last.totalTokens !== undefined) {
    parts.push(`${formatCompactTokens(last.totalTokens)} tokens`);
  }
  if (last.cachedReadTokens) {
    parts.push(`${formatCompactTokens(last.cachedReadTokens)} cached`);
  }
  return parts.join(" · ");
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium text-foreground">
        {value}
      </dd>
    </div>
  );
}

/**
 * What the session has used so far: the model, tokens for the last turn and
 * the whole session, cost, and how much of the account's usage windows is
 * spent. Shows only what the agent reported.
 */
export function LocalAgentUsage({
  view,
  now = Date.now(),
}: {
  view: View | null;
  now?: number;
}) {
  const usage = view?.usage ?? null;
  const last = formatLastTurn(view?.lastTurnUsage ?? null);
  const totals = view?.usageTotals ?? null;
  const windows = usage?.rateLimit?.windows ?? [];
  if (!usage && !last && totals?.totalTokens === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        Usage appears after the first turn.
      </p>
    );
  }
  return (
    <div className="space-y-2" data-testid="local-agent-usage">
      <dl className="space-y-1">
        {usage?.model ? <Row label="Model" value={usage.model} /> : null}
        {usage ? (
          <Row
            label="Context"
            value={`${formatCompactTokens(usage.used)} of ${formatCompactTokens(usage.size)}`}
          />
        ) : null}
        {last ? <Row label="Last turn" value={last} /> : null}
        {totals && totals.turns > 0 && totals.totalTokens !== undefined ? (
          <Row
            label={`Session (${totals.turns} ${totals.turns === 1 ? "turn" : "turns"})`}
            value={`${formatCompactTokens(totals.totalTokens)} tokens`}
          />
        ) : null}
        {usage?.cost ? <Row label="Cost" value={formatCost(usage.cost)} /> : null}
      </dl>
      {windows.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Account usage
          </p>
          {windows.map((window) => {
            const percent = Math.min(100, Math.round(window.utilization * 100));
            return (
              <div key={window.name} className="space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span>{quotaWindowLabel(window.name)}</span>
                  <span className="text-muted-foreground">
                    {percent}%
                    {window.resetsAt !== undefined
                      ? ` · ${formatReset(window.resetsAt, now)}`
                      : ""}
                  </span>
                </div>
                <Progress
                  value={percent}
                  aria-label={`${quotaWindowLabel(window.name)} usage`}
                  className="h-1.5"
                />
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
