import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { G2OSessionList } from "../G2OSessionList";
import type { G2OSession } from "../g2o-swarm-api";

function session(id: string, endStatePass: boolean, judgePassed: boolean): G2OSession {
  return {
    id,
    goalId: "g2o-visual-release-rollback",
    templateId: "g2o-visual-release-rollback",
    wave: 1,
    trial: 1,
    persona: { id: "friendly", name: "Patient, friendly user", style: "patient", role: "an engineer sketching an architecture diagram" },
    status: "done",
    messages: [{ role: "user", text: "Sketch our release flow." }],
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    latencyMs: 1,
    verification: {
      pass: endStatePass,
      missingOrWrong: endStatePass ? [] : ['missing edge "Deploy to production" -> "Deploy to staging"'],
      collateral: [],
      created: [],
    },
    judge: { status: "graded", score: judgePassed ? 1 : 0, verdict: judgePassed ? "pass" : "fail", passed: judgePassed, reason: "Looks right." },
  };
}

it("flags sessions where the LLM judge and the end-state check disagree, and says which decides", async () => {
  const user = userEvent.setup();
  render(<G2OSessionList sessions={[session("agree", true, true), session("disagree", false, true)]} />);
  expect(screen.getByRole("columnheader", { name: "End-state check" })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: "LLM judge" })).toBeVisible();
  const rows = screen.getAllByRole("row").slice(1);
  expect(within(rows[0]).getByText("as an engineer sketching an architecture diagram")).toBeVisible();
  expect(within(rows[0]).queryByText("disagrees")).toBeNull();
  expect(within(rows[1]).getByText("disagrees")).toBeVisible();

  await user.click(rows[1]);
  expect(screen.getByRole("status")).toHaveTextContent(
    'The LLM judge passed this session, but the end-state check failed (missing edge "Deploy to production" -> "Deploy to staging"). The end-state check decides the result.',
  );
  expect(screen.getByText(/Missing or wrong: missing edge/)).toBeVisible();
});
