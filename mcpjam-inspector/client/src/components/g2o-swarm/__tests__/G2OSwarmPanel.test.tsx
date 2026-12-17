import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { authFetch } from "@/lib/session-token";
import type { G2ORunConfig } from "../g2o-swarm-api";
import { G2OSwarmPanel } from "../G2OSwarmPanel";

vi.mock("@/lib/session-token", () => ({ authFetch: vi.fn() }));

async function openPanel() {
  const user = userEvent.setup();
  const suite = {
    id: "workbench-linear",
    dataset: { id: "workbench", label: "WorkBench" },
    environment: { label: "Linear" },
    ready: true,
  };
  const config = {
    suite: suite.id,
    goalIds: ["wb-pm-033"],
    trials: 1,
    agentModel: "api-model",
    personaModel: "api-model",
    judgeModel: "api-model",
  };
  const tasks = [
    {
      goalId: "wb-pm-033",
      template: "Complete tasks",
      text: "Complete Anaya's tasks",
    },
  ];
  const legacy = {
    id: "legacy",
    status: "done",
    config,
    suite: suite.id,
    createdAt: 1,
    goals: config.goalIds.length,
    phase: "Done",
    waves: [config.goalIds],
    sessions: [],
    unattributed: [],
    leftovers: [],
  };
  let submitted: Partial<G2ORunConfig> | undefined;
  vi.mocked(authFetch).mockImplementation(async (url, init) => {
    switch (String(url).split("?")[0]) {
      case "/api/mcp/g2o-swarm/suites":
        return Response.json({ suites: [suite] });
      case "/api/mcp/g2o-swarm/tasks":
        return Response.json({ tasks, defaults: config });
      case "/api/mcp/g2o-swarm/plan":
        return Response.json({ waves: legacy.waves });
      case "/api/mcp/g2o-swarm/runs":
        if (init?.method === "POST") {
          submitted = JSON.parse(String(init.body));
          return Response.json({ id: "result" });
        }
        return Response.json({ runs: [legacy] });
      case "/api/mcp/g2o-swarm/runs/result":
        return Response.json({ ...legacy, id: "result", config: submitted });
      case "/api/mcp/g2o-swarm/runs/legacy":
        return Response.json(legacy);
      default:
        throw new Error(`Unexpected G2O request ${url}`);
    }
  });
  render(<G2OSwarmPanel />);
  await screen.findAllByDisplayValue("api-model");
  const harness = screen.getByRole("combobox", { name: "Harness" });
  const start = screen.getByRole("button", { name: "Start run" });
  const choose = async (name: string) => {
    await user.click(harness);
    await user.click(await screen.findByRole("option", { name }));
  };
  return { user, harness, start, choose, submitted: () => submitted };
}

it("keeps direct API as the default and labels older reports without a harness", async () => {
  const { user, harness, start, submitted } = await openPanel();
  expect(harness).toHaveTextContent("Direct API");
  await user.click(screen.getByRole("button", { name: /legacy/ }));
  const report = within(screen.getByRole("main"));
  expect(await report.findByText(/Direct API · api-model/)).toBeVisible();
  await user.click(start);
  await report.findByText("Run result");
  expect(submitted()).toMatchObject({
    harness: "direct",
    agentModel: "api-model",
    personaModel: "api-model",
    judgeModel: "api-model",
  });
});

it("keeps the Codex model separate across switches and sends the harness to the runner", async () => {
  const { user, start, choose, submitted } = await openPanel();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("checkbox", { name: /wb-pm-033/ }));
  await choose("Codex App Server");
  const model = screen.getByLabelText("Codex agent model");
  expect(model).toHaveValue("gpt-6.1-terra");
  expect(screen.getByText(/sign in to the local Codex CLI/i)).toBeVisible();
  await user.clear(model);
  expect(start).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter all three model names");
  await user.type(model, "gpt-6.1-sol");
  const persona = screen.getByLabelText("Simulated user model");
  await user.clear(persona);
  expect(start).toBeDisabled();
  await user.type(persona, "analysis-model");
  const judge = screen.getByLabelText("Judge model (also labels sentiment)");
  await user.clear(judge);
  await user.type(judge, "judge-model");
  await choose("Direct API");
  expect(screen.queryByLabelText("Codex agent model")).toBeNull();
  expect(screen.getByLabelText("Agent model")).toHaveValue("api-model");
  await choose("Codex App Server");
  expect(screen.getByLabelText("Codex agent model")).toHaveValue("gpt-6.1-sol");
  await user.click(start);
  expect(
    await screen.findByText(
      /Codex App Server · gpt-6.1-sol · Medium reasoning/,
    ),
  ).toBeVisible();
  expect(submitted()).toMatchObject({
    harness: "codex",
    goalIds: ["wb-pm-033"],
    agentModel: "gpt-6.1-sol",
    personaModel: "analysis-model",
    judgeModel: "judge-model",
  });
});

it("runs Claude Code with Claude as the simulated user and an API judge", async () => {
  const { user, start, choose, submitted } = await openPanel();
  await choose("Claude Code");
  expect(screen.getByLabelText("Claude Code agent model")).toHaveValue("claude-sonnet-5-5");
  expect(screen.getByLabelText("Simulated user model")).toHaveValue("claude-code/claude-haiku-5-5");
  expect(screen.getByLabelText("Judge model (also labels sentiment)")).toHaveValue("api-model");
  await user.click(start);
  expect(await screen.findByText(/Claude Code · claude-sonnet-5-5/)).toBeVisible();
  expect(submitted()).toMatchObject({
    harness: "claude-code",
    agentModel: "claude-sonnet-5-5",
    personaModel: "claude-code/claude-haiku-5-5",
    judgeModel: "api-model",
  });
});
