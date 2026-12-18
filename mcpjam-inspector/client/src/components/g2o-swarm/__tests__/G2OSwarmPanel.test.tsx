import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { authFetch } from "@/lib/session-token";
import type { G2ORunConfig } from "../g2o-swarm-api";
import { G2OSwarmPanel } from "../G2OSwarmPanel";

vi.mock("@/lib/session-token", () => ({ authFetch: vi.fn() }));

async function openPanel(label = "Harness") {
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
      case "/api/mcp/g2o-swarm/antigravity/models":
        return Response.json({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: "gemini-4-neon",
          options: [
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          ],
        });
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
  await screen.findByRole("combobox", { name: label });
  const harness = screen.getByRole("combobox", { name: label });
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

it("runs Antigravity (agy acp) with selected Gemini model and thought level", async () => {
  const { user, start, choose, submitted } = await openPanel();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("checkbox", { name: /wb-pm-033/ }));
  await choose("Antigravity (agy acp)");

  const modelTrigger = await screen.findByRole("combobox", {
    name: "Antigravity Gemini model",
  });
  await user.click(modelTrigger);
  await user.click(await screen.findByRole("option", { name: "Gemini 4 Hydrogen" }));

  const thoughtTrigger = screen.getByRole("combobox", { name: "Thought level" });
  await user.click(thoughtTrigger);
  await user.click(await screen.findByRole("option", { name: "Medium" }));

  await user.click(start);
  expect(
    await screen.findByText(
      /Antigravity \(agy acp\) · gemini-4-hydrogen · medium thought/,
    ),
  ).toBeVisible();
  expect(submitted()).toMatchObject({
    harness: "antigravity",
    thoughtLevel: "medium",
    goalIds: ["wb-pm-033"],
    agentModel: "gemini-4-hydrogen",
    personaModel: "api-model",
    judgeModel: "api-model",
  });
});

it("defaults to pure local Antigravity mode when no API keys are configured", async () => {
  const user = userEvent.setup();
  let submitted: Partial<G2ORunConfig> | undefined;
  const suite = {
    id: "workbench-linear",
    dataset: { id: "workbench", label: "WorkBench" },
    environment: { label: "Linear" },
    ready: true,
  };
  const defaults = {
    suite: suite.id,
    harness: "antigravity",
    goalIds: ["wb-pm-033"],
    trials: 1,
    agentModel: "gemini-4-neon",
    personaModel: "gemini-4-hydrogen",
    judgeModel: "gemini-4-hydrogen",
  };
  vi.mocked(authFetch).mockImplementation(async (url, init) => {
    switch (String(url).split("?")[0]) {
      case "/api/mcp/g2o-swarm/antigravity/models":
        return Response.json({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: "gemini-4-neon",
          options: [
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          ],
        });
      case "/api/mcp/g2o-swarm/suites":
        return Response.json({ suites: [suite] });
      case "/api/mcp/g2o-swarm/tasks":
        return Response.json({
          tasks: [{ goalId: "wb-pm-033", template: "Complete tasks", text: "Complete Anaya's tasks" }],
          defaults,
          localOnly: true,
        });
      case "/api/mcp/g2o-swarm/plan":
        return Response.json({ waves: [["wb-pm-033"]] });
      case "/api/mcp/g2o-swarm/runs":
        if (init?.method === "POST") {
          submitted = JSON.parse(String(init.body));
          return Response.json({ id: "local-run" });
        }
        return Response.json({ runs: [] });
      case "/api/mcp/g2o-swarm/runs/local-run":
        return Response.json({
          id: "local-run",
          status: "done",
          config: submitted,
          suite: suite.id,
          createdAt: 1,
          phase: "Done",
          waves: [["wb-pm-033"]],
          sessions: [],
          unattributed: [],
          leftovers: [],
        });
      default:
        throw new Error(`Unexpected G2O request ${url}`);
    }
  });

  render(<G2OSwarmPanel />);
  const harness = await screen.findByRole("combobox", { name: "Harness" });
  expect(harness).toHaveTextContent("Antigravity (agy acp)");
  expect(screen.getByText(/No API key required/i)).toBeVisible();
  expect(
    screen.getByRole("combobox", { name: "Local Gemini model (simulated user and judge)" }),
  ).toHaveTextContent("Gemini 4 Hydrogen");

  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("checkbox", { name: /wb-pm-033/ }));
  await user.click(screen.getByRole("button", { name: "Start run" }));

  await screen.findByText("Run local-run");
  expect(submitted).toMatchObject({
    harness: "antigravity",
    agentModel: "gemini-4-neon",
    personaModel: "gemini-4-hydrogen",
    judgeModel: "gemini-4-hydrogen",
  });
});

it("displays split isolation badges, filters runs by split, and supports skipJudgeAndClassifier", async () => {
  const user = userEvent.setup();
  let submitted: Partial<G2ORunConfig> | undefined;
  const authoredSuite = {
    id: "authored-excalidraw",
    split: "authored",
    dataset: { id: "g2o_authored_visual", label: "g2o-authored Visual" },
    environment: { label: "Excalidraw" },
    ready: true,
  };
  const defaults = {
    suite: authoredSuite.id,
    harness: "antigravity",
    goalIds: ["g2o-visual-001"],
    trials: 1,
    agentModel: "gemini-4-hydrogen",
    personaModel: "gemini-4-hydrogen",
    judgeModel: "gemini-4-hydrogen",
  };
  const runsList = [
    {
      id: "main-run",
      createdAt: 1,
      status: "done",
      phase: "Done",
      suite: "workbench-linear",
      split: "main",
      goals: 1,
      sessions: 1,
    },
    {
      id: "authored-run",
      createdAt: 2,
      status: "done",
      phase: "Done",
      suite: authoredSuite.id,
      split: "authored",
      goals: 1,
      sessions: 1,
    },
  ];
  vi.mocked(authFetch).mockImplementation(async (url, init) => {
    switch (String(url).split("?")[0]) {
      case "/api/mcp/g2o-swarm/antigravity/models":
        return Response.json({
          installed: true,
          installHint: "Install Antigravity CLI",
          currentValue: "gemini-4-hydrogen",
          options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
        });
      case "/api/mcp/g2o-swarm/suites":
        return Response.json({ suites: [authoredSuite] });
      case "/api/mcp/g2o-swarm/tasks":
        return Response.json({
          tasks: [{ goalId: "g2o-visual-001", template: "Visual", text: "Draw diagram" }],
          defaults,
          localOnly: true,
        });
      case "/api/mcp/g2o-swarm/plan":
        return Response.json({ waves: [["g2o-visual-001"]] });
      case "/api/mcp/g2o-swarm/runs":
        if (init?.method === "POST") {
          submitted = JSON.parse(String(init.body));
          return Response.json({ id: "authored-run" });
        }
        return Response.json({ runs: runsList });
      case "/api/mcp/g2o-swarm/runs/authored-run":
        return Response.json({
          id: "authored-run",
          status: "done",
          config: submitted ?? defaults,
          suite: authoredSuite.id,
          createdAt: 2,
          phase: "Done",
          waves: [["g2o-visual-001"]],
          sessions: [],
          unattributed: [],
          leftovers: [],
        });
      default:
        throw new Error(`Unexpected G2O request ${url}`);
    }
  });

  render(<G2OSwarmPanel />);
  expect(await screen.findByText("authored (excluded from main)")).toBeVisible();
  expect(screen.getByRole("button", { name: /main-run/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "authored" }));
  expect(screen.queryByRole("button", { name: /main-run/ })).toBeNull();
  expect(screen.getByRole("button", { name: /authored-run/ })).toBeVisible();

  await user.click(screen.getByRole("checkbox", { name: /g2o-visual-001/ }));
  await user.click(screen.getByRole("checkbox", { name: /Skip LLM judge and classifier/i }));
  await user.click(screen.getByRole("button", { name: "Start run" }));

  expect(await screen.findByText(/end-state only/)).toBeVisible();
  expect(submitted?.skipJudgeAndClassifier).toBe(true);
});

it("offers only local clients in a demo", async () => {
  const previous = window.__MCP_RUNTIME_CONFIG__;
  try {
    window.__MCP_RUNTIME_CONFIG__ = { localDemo: true };
    const { user, harness } = await openPanel("Local client");
    expect(harness).toHaveTextContent("Antigravity");
    await user.click(harness);
    expect(screen.queryByRole("option", { name: "Direct API" })).toBeNull();
    expect(screen.getByRole("option", { name: "Codex App Server" })).toBeVisible();
  } finally {
    window.__MCP_RUNTIME_CONFIG__ = previous;
  }
});

it("runs one Codex turn without a simulated user or judge in a Codex-only demo", async () => {
  const previous = window.__MCP_RUNTIME_CONFIG__;
  vi.stubEnv("VITE_DEMO_CODEX_ONLY", "true");
  try {
    window.__MCP_RUNTIME_CONFIG__ = { localDemo: true };
    const { user, harness, start, submitted } = await openPanel("Local client");
    expect(harness).toHaveTextContent("Codex App Server");
    expect(harness).toBeDisabled();
    await user.click(start);
    expect(submitted()).toMatchObject({
      harness: "codex",
      maxPersonaTurns: 0,
      skipJudgeAndClassifier: true,
    });
  } finally {
    vi.unstubAllEnvs();
    window.__MCP_RUNTIME_CONFIG__ = previous;
  }
});
