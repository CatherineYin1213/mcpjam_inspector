import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { G2OTaxonomies } from "../G2OTaxonomies";
import type { G2OFlowAxis, G2OFlowReport } from "../g2o-swarm-api";

const AXES: G2OFlowAxis[] = ["goal", "behavior", "outcome", "sentiment"];
const TITLES = { goal: "Goal", behavior: "Behavior", outcome: "Outcome", sentiment: "Sentiment" };
const history = [
  { step: "generate" as const, batch: 0, categories: 3 },
  { step: "review" as const, batch: 1, categories: 2 },
];
const node = (stage: G2OFlowAxis, key: string, count: number, passed: number, failed: number) => ({
  id: `${stage}:${key}`,
  stage,
  key,
  label: key,
  description: "",
  count,
  clickable: true,
  passed,
  failed,
});

function makeReport(): G2OFlowReport {
  const one = (axis: G2OFlowAxis): G2OFlowReport["taxonomies"][G2OFlowAxis] => ({
    axis,
    categories: [{ id: "only", name: `Only ${axis}`, description: "d" }],
    history,
  });
  return {
    runId: "r1",
    createdAt: 1,
    model: "m",
    method: {
      name: "TNT-LLM",
      batchSize: 8,
      llmLabelLimit: 200,
      llmLabeled: 4,
      classifierLabeled: 0,
      classifierAgreement: { behavior: 0.79 },
    },
    summaries: [],
    labels: [],
    personas: [],
    metrics: { sessions: 4, verified: 4, passed: 3, positiveOnFailed: 0, politenessOnlyOnFailed: 0 },
    usage: { calls: 1, inputTokens: 0, outputTokens: 0 },
    taxonomies: {
      goal: one("goal"),
      behavior: {
        axis: "behavior",
        categories: [
          { id: "rare", name: "Gave up early", description: "Stopped after an error" },
          { id: "common", name: "Search, then act", description: "Looked up first" },
        ],
        history,
      },
      outcome: one("outcome"),
      sentiment: {
        axis: "sentiment",
        categories: [{ id: "happy", name: "Satisfied", description: "Thanked", tone: "positive" as const }],
        history,
      },
    },
    sankey: {
      nodes: [
        node("goal", "only", 4, 3, 1),
        node("behavior", "rare", 1, 0, 0),
        node("behavior", "common", 3, 2, 1),
        node("outcome", "only", 4, 3, 1),
        node("sentiment", "happy", 4, 3, 1),
      ],
      links: [],
      foldedGoalCount: 0,
    },
  };
}

describe("G2OTaxonomies", () => {
  it("lists each column's categories by session count with pass counts", async () => {
    render(<G2OTaxonomies report={makeReport()} axes={AXES} titles={TITLES} />);
    await userEvent.click(screen.getByRole("button", { name: /Taxonomies/ }));

    const behavior = screen.getByRole("region", { name: "Behavior taxonomy" });
    const names = within(behavior).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(names[0]).toContain("Search, then act");
    expect(names[0]).toContain("2/3 passed");
    expect(names[1]).toContain("Gave up early");
    expect(names[1]).toContain("not verified");
    expect(within(behavior).getByText("2 categories · 4 sessions")).toBeTruthy();
    expect(within(behavior).getByText("Classifier agrees 79%")).toBeTruthy();
    expect(within(behavior).getByText("Generated 3")).toBeTruthy();

    const goal = screen.getByRole("region", { name: "Goal taxonomy" });
    expect(within(goal).getByText("1 category · 4 sessions")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Sentiment taxonomy" })).getByText("positive")).toBeTruthy();
  });
});
