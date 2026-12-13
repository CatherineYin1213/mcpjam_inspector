import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  emptyAgentSessionView,
  type AgentSessionView,
} from "@/lib/agent-sessions/agent-session-view";
import { AgentSessionsStore } from "@/lib/agent-sessions/agent-sessions-store";
import { LocalAgentToolsPane } from "../local-agent-tools-pane";
import {
  LocalAgentUsage,
  localAgentUsageDetails,
  quotaWindowLabel,
} from "../local-agent-usage";

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

function viewWith(patch: Partial<AgentSessionView>): AgentSessionView {
  return { ...emptyAgentSessionView("s1"), ...patch };
}

const claudeView = viewWith({
  usage: {
    used: 20_000,
    size: 200_000,
    cost: { amount: 0.0123, currency: "USD" },
    model: "claude-haiku-5-5",
    rateLimit: {
      windows: [
        { name: "five_hour", utilization: 0.14, resetsAt: NOW / 1000 + 7200 },
        { name: "seven_day", utilization: 0.03 },
      ],
    },
  },
  lastTurnUsage: { inputTokens: 18_000, outputTokens: 120, cachedReadTokens: 9_000 },
  usageTotals: { turns: 2, totalTokens: 36_500 },
});

describe("localAgentUsageDetails", () => {
  it("is empty before any usage", () => {
    expect(localAgentUsageDetails(null)).toEqual([]);
    expect(localAgentUsageDetails(viewWith({}))).toEqual([]);
  });

  it("shows context, cost and the quota windows", () => {
    expect(localAgentUsageDetails(claudeView)).toEqual([
      "20.0k/200.0k (10%) · $0.012",
      "5-hour 14% · 7-day 3%",
    ]);
  });

  it("falls back to the last turn's tokens", () => {
    expect(
      localAgentUsageDetails(viewWith({ lastTurnUsage: { totalTokens: 1_500 } })),
    ).toEqual(["1.5k tok"]);
  });
});

describe("quotaWindowLabel", () => {
  it("reads the agent's window names", () => {
    expect(quotaWindowLabel("five_hour")).toBe("5-hour");
    expect(quotaWindowLabel("seven_day")).toBe("7-day");
    expect(quotaWindowLabel("monthly_credits")).toBe("monthly credits");
  });
});

describe("LocalAgentUsage", () => {
  it.each([0, 312])("shows a total-only turn with %i tokens", (totalTokens) => {
    const view = viewWith({ lastTurnUsage: { totalTokens } });
    render(<LocalAgentUsage view={view} />);
    expect(screen.getByText("Last turn").nextElementSibling).toHaveTextContent(
      `${totalTokens} tokens`,
    );
  });

  it("omits the turn row when no counts are available", () => {
    const view = viewWith({ usage: { used: 0, size: 4096 }, lastTurnUsage: {} });
    render(<LocalAgentUsage view={view} />);
    expect(screen.queryByText("Last turn")).toBeNull();
    expect(screen.getByText("0 of 4.1k")).toBeInTheDocument();
  });

  it("keeps the session total when the latest turn has no count breakdown", () => {
    const view = viewWith({
      lastTurnUsage: {},
      usageTotals: { turns: 2, totalTokens: 312 },
    });
    render(<LocalAgentUsage view={view} />);
    expect(screen.queryByText("Last turn")).toBeNull();
    expect(screen.getByText("312 tokens")).toBeInTheDocument();
  });

  it("shows small context counts consistently in the tools sidebar", () => {
    const view = viewWith({ usage: { used: 312, size: 4096 } });
    const store = new AgentSessionsStore("project");
    vi.spyOn(store, "getSnapshot").mockReturnValue({
      ...store.getSnapshot(),
      sessions: { s1: { view, summary: null } },
    });
    render(
      <LocalAgentToolsPane
        localAgent={{
          agentLabel: "Codex",
          testIdPrefix: "codex",
          store,
          sessionId: "s1",
          mcpServers: [],
        }}
      />,
    );
    expect(screen.getByText("Context: 312 / 4.1k (8%)")).toBeInTheDocument();
  });

  it("says usage is coming before the first turn", () => {
    render(<LocalAgentUsage view={viewWith({})} now={NOW} />);
    expect(screen.getByText("Usage appears after the first turn.")).toBeTruthy();
  });

  it("lists the model, turn and session tokens, cost and quota", () => {
    render(<LocalAgentUsage view={claudeView} now={NOW} />);
    expect(screen.getByText("claude-haiku-5-5")).toBeTruthy();
    expect(screen.getByText("18.0k in · 120 out · 9.0k cached")).toBeTruthy();
    expect(screen.getByText("Session (2 turns)")).toBeTruthy();
    expect(screen.getByText("36.5k tokens")).toBeTruthy();
    expect(screen.getByText("$0.012")).toBeTruthy();
    expect(screen.getByText("14% · resets in 2 h")).toBeTruthy();
    expect(screen.getByLabelText("5-hour usage")).toBeTruthy();
  });
});
