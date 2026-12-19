import { render, screen, waitFor, within } from "@testing-library/react";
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
  const sheet = await openSheet(user);
  const harness = await sheet.findByRole("radiogroup", { name: label });
  const start = sheet.getByRole("button", { name: "Start run" });
  const choose = (name: string) => user.click(sheet.getByRole("radio", { name }));
  return { user, harness, start, choose, submitted: () => submitted };
}

async function openSheet(user: ReturnType<typeof userEvent.setup>) {
  const [newRun] = await screen.findAllByRole("button", { name: "New run" });
  await user.click(newRun);
  return within(await screen.findByRole("dialog"));
}

const openAdvanced = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /Advanced: simulated user and judge/ }));

const expectChecked = (name: string) =>
  expect(screen.getByRole("radio", { name })).toHaveAttribute("aria-checked", "true");

it("opens no finished run by default, keeps direct API as the default and labels older reports without a harness", async () => {
  const { user, start, submitted } = await openPanel();
  expect(await screen.findByText("Pick a run on the left to open its report.")).toBeInTheDocument();
  expectChecked("Direct API");
  await user.click(start);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await within(screen.getByRole("main")).findByText("result")).toBeVisible();
  expect(submitted()).toMatchObject({
    harness: "direct",
    agentModel: "api-model",
    personaModel: "api-model",
    judgeModel: "api-model",
  });
  const rail = within(screen.getByRole("complementary", { name: "History" }));
  await user.click(rail.getByRole("button", { name: /^WorkBench · Linear/ }));
  expect(await screen.findByText(/Direct API · api-model/)).toBeVisible();
});

it("keeps the Codex model separate across switches and sends the harness to the runner", async () => {
  const { user, start, choose, submitted } = await openPanel();
  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("checkbox", { name: /wb-pm-033/ }));
  await choose("Codex");
  const model = screen.getByLabelText("Codex agent model");
  expect(model).toHaveValue("gpt-6.1-terra");
  expect(screen.getByText(/sign in to the local Codex CLI/i)).toBeVisible();
  await user.clear(model);
  expect(start).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("Enter all three model names");
  await user.type(model, "gpt-6.1-sol");
  await openAdvanced(user);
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
  await choose("Codex");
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
  await openAdvanced(user);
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
  await choose("Antigravity");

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
  expect(await screen.findByText(/No runs yet/)).toBeVisible();
  expect(screen.getAllByRole("button", { name: "New run" })).toHaveLength(1);
  await openSheet(user);
  await screen.findByRole("radiogroup", { name: "Harness" });
  expectChecked("Antigravity");
  expect(await screen.findByText(/No API key required/i)).toBeVisible();
  await openAdvanced(user);
  expect(
    screen.getByRole("combobox", { name: "Local Gemini model (simulated user and judge)" }),
  ).toHaveTextContent("Gemini 4 Hydrogen");

  await user.click(screen.getByRole("button", { name: "Clear" }));
  await user.click(screen.getByRole("checkbox", { name: /wb-pm-033/ }));
  await user.click(screen.getByRole("button", { name: "Start run" }));

  await screen.findByText("local-run");
  expect(submitted).toMatchObject({
    harness: "antigravity",
    agentModel: "gemini-4-neon",
    personaModel: "gemini-4-hydrogen",
    judgeModel: "gemini-4-hydrogen",
  });
});

it("displays split isolation badges, names the split on each card, and supports skipJudgeAndClassifier", async () => {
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
  // Newest first, as the server sends them.
  const runsList = [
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
          return Response.json({ id: "authored-run-2" });
        }
        return Response.json({ runs: runsList });
      case "/api/mcp/g2o-swarm/runs/authored-run":
      case "/api/mcp/g2o-swarm/runs/authored-run-2":
        return Response.json({
          id: submitted ? "authored-run-2" : "authored-run",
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
  const rail = within(await screen.findByRole("complementary", { name: "History" }));
  await user.click(await rail.findByRole("button", { name: /g2o-authored Visual · Excalidraw/ }));
  expect(await screen.findByText("authored (excluded from main)")).toBeVisible();
  // One history list, no split filter: each card names its split.
  expect(rail.queryByRole("button", { name: "authored" })).toBeNull();
  expect(rail.getByRole("button", { name: /workbench-linear/ })).toBeVisible();
  expect(rail.getByRole("button", { name: /g2o-authored Visual · Excalidraw.*· authored/ })).toBeVisible();

  await openSheet(user);
  await user.click(await screen.findByRole("checkbox", { name: /g2o-visual-001/ }));
  await openAdvanced(user);
  await user.click(screen.getByRole("checkbox", { name: /Skip LLM judge and classifier/i }));
  await user.click(screen.getByRole("button", { name: "Start run" }));

  expect(await screen.findByText(/end-state only/)).toBeVisible();
  expect(submitted?.skipJudgeAndClassifier).toBe(true);
});

it("offers only local clients in a demo", async () => {
  const previous = window.__MCP_RUNTIME_CONFIG__;
  try {
    window.__MCP_RUNTIME_CONFIG__ = { localDemo: true };
    await openPanel("Local client");
    expectChecked("Antigravity");
    expect(screen.queryByRole("radio", { name: "Direct API" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Codex" })).toBeVisible();
  } finally {
    window.__MCP_RUNTIME_CONFIG__ = previous;
  }
});

it("runs one Codex turn without a simulated user or judge in a Codex-only demo", async () => {
  const previous = window.__MCP_RUNTIME_CONFIG__;
  vi.stubEnv("VITE_DEMO_CODEX_ONLY", "true");
  try {
    window.__MCP_RUNTIME_CONFIG__ = { localDemo: true };
    const { user, start, submitted } = await openPanel("Local client");
    expectChecked("Codex");
    expect(screen.getByRole("radio", { name: "Codex" })).toBeDisabled();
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

it("lists a failed session under Needs a look, opens it, and runs a finished run again", async () => {
  const user = userEvent.setup();
  const suite = {
    id: "authored-excalidraw",
    split: "authored",
    dataset: { id: "g2o_diagrams", label: "G2O diagrams (drawing, 6 tasks, authored split)" },
    environment: { label: "Excalidraw" },
    ready: true,
  };
  const config = {
    suite: suite.id,
    harness: "codex",
    goalIds: ["g2o-visual-release-rollback"],
    trials: 2,
    agentModel: "gpt-6.1-terra",
    personaModel: "judge-model",
    judgeModel: "judge-model",
  };
  const session = (id: string, trial: number, pass: boolean) => ({
    id,
    goalId: "g2o-visual-release-rollback",
    templateId: "release-rollback",
    wave: 1,
    trial,
    persona: { id: "friendly", name: "Patient, friendly user", style: "polite" },
    status: "done",
    messages: [{ role: "user", text: "Sketch our release flow" }],
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    latencyMs: 1,
    verification: {
      pass,
      missingOrWrong: pass ? [] : ['arrow not drawn: "Deploy to production" → "Deploy to staging"'],
      collateral: [],
      created: [],
    },
    judge: { status: "graded", score: 1, verdict: "pass", passed: true, reason: "Looks right." },
  });
  const run = {
    id: "run-1",
    createdAt: 1,
    updatedAt: 2,
    status: "done",
    phase: "Done",
    config,
    waves: [config.goalIds],
    sessions: [session("s1", 1, true), session("s2", 2, false)],
    unattributed: [],
    leftovers: [],
  };
  vi.mocked(authFetch).mockImplementation(async (url) => {
    switch (String(url).split("?")[0]) {
      case "/api/mcp/g2o-swarm/suites":
        return Response.json({ suites: [suite] });
      case "/api/mcp/g2o-swarm/tasks":
        return Response.json({
          tasks: [{ goalId: "g2o-visual-release-rollback", template: "Visual", text: "Release flow" }],
          defaults: config,
        });
      case "/api/mcp/g2o-swarm/plan":
        return Response.json({ waves: [config.goalIds] });
      case "/api/mcp/g2o-swarm/runs":
        return Response.json({
          runs: [
            {
              id: run.id,
              createdAt: 1,
              status: "done",
              phase: "Done",
              suite: suite.id,
              split: "authored",
              goals: 1,
              sessions: 2,
              harness: "codex",
              agentModel: "gpt-6.1-terra",
              trials: 2,
              outcomes: ["pass", "fail"],
            },
          ],
        });
      case "/api/mcp/g2o-swarm/runs/run-1":
        return Response.json(run);
      default:
        throw new Error(`Unexpected G2O request ${url}`);
    }
  });

  render(<G2OSwarmPanel />);
  const rail = within(await screen.findByRole("complementary", { name: "History" }));
  expect(
    await rail.findByRole("button", {
      name: /^G2O diagrams · Excalidraw.*Codex · gpt-6.1-terra · 1 goal × 2.*1\/2 passed · 1 to review/,
    }),
  ).toBeVisible();
  await user.click(rail.getByRole("button", { name: /^G2O diagrams · Excalidraw/ }));
  expect(await screen.findByRole("heading", { name: "G2O diagrams · Excalidraw" })).toBeVisible();

  const look = within(await screen.findByRole("region", { name: "Needs a look" }));
  expect(look.getByText(/arrow not drawn/)).toBeVisible();
  await user.click(look.getByRole("button", { name: "Open session" }));
  expect(screen.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByText(/Missing or wrong: arrow not drawn/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Run again" }));
  const sheet = within(await screen.findByRole("dialog", { name: "Run again" }));
  expect(sheet.getByRole("radio", { name: "Codex" })).toHaveAttribute("aria-checked", "true");
  expect(sheet.getByLabelText("Trials per goal")).toHaveValue(2);
  expect(sheet.getByRole("checkbox", { name: /g2o-visual-release-rollback/ })).toBeChecked();
  expect(sheet.getByText("1 goal × 2 trials = 2 sessions")).toBeVisible();
});

it("shows a running run's progress in its rail card and report header", async () => {
  const suite = {
    id: "authored-excalidraw",
    split: "authored",
    dataset: { id: "g2o_diagrams", label: "G2O diagrams (drawing, 6 tasks, authored split)" },
    environment: { label: "Excalidraw" },
    ready: true,
  };
  const config = {
    suite: suite.id,
    harness: "codex",
    goalIds: ["g2o-visual-release-rollback"],
    trials: 3,
    agentModel: "gpt-6.1-terra",
    personaModel: "judge-model",
    judgeModel: "judge-model",
  };
  const session = (id: string, trial: number, status: "done" | "running") => ({
    id,
    goalId: "g2o-visual-release-rollback",
    templateId: "release-rollback",
    wave: 1,
    trial,
    persona: { id: "friendly", name: "Patient, friendly user", style: "polite" },
    status,
    messages: [],
    toolCalls: [],
    usage: { inputTokens: 1, outputTokens: 1 },
    latencyMs: 1,
    ...(status === "done" ? { verification: { pass: true, missingOrWrong: [], collateral: [], created: [] } } : {}),
  });
  const run = {
    id: "run-1",
    createdAt: 1,
    updatedAt: 2,
    status: "running",
    phase: "Running wave 1 of 1",
    config,
    waves: [config.goalIds],
    sessions: [session("s1", 1, "done"), session("s2", 2, "running")],
    unattributed: [],
    leftovers: [],
  };
  let runLoads = 0;
  vi.mocked(authFetch).mockImplementation(async (url) => {
    switch (String(url).split("?")[0]) {
      case "/api/mcp/g2o-swarm/suites":
        return Response.json({ suites: [suite] });
      case "/api/mcp/g2o-swarm/runs":
        // The list was saved before any session finished; the open run's detail is newer.
        return Response.json({
          runs: [
            {
              id: run.id,
              createdAt: 1,
              status: "running",
              phase: "Planning",
              suite: suite.id,
              split: "authored",
              goals: 1,
              sessions: 0,
              harness: "codex",
              agentModel: "gpt-6.1-terra",
              trials: 3,
              outcomes: [],
            },
          ],
        });
      case "/api/mcp/g2o-swarm/runs/run-1":
        runLoads += 1;
        // Long polling: after the first answer, hold the request as the server would.
        return runLoads === 1 ? Response.json(run) : new Promise<Response>(() => {});
      default:
        throw new Error(`Unexpected G2O request ${url}`);
    }
  });

  render(<G2OSwarmPanel />);
  const rail = within(await screen.findByRole("complementary", { name: "History" }));
  expect(await rail.findByRole("button", { name: /Running · 1\/3 done/ })).toBeVisible();
  // The run's badge in the header, and the running session's in the In progress list.
  expect(screen.getAllByText("Running", { selector: "[data-slot=badge]" })).toHaveLength(2);
  expect(screen.getByText("Running wave 1 of 1")).toBeVisible();
  expect(screen.getByText("1 of 3 sessions done · 1 in progress")).toBeVisible();
  expect(screen.getByRole("progressbar", { name: "Sessions done" })).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByRole("button", { name: "Stop run" })).toBeVisible();
  expect(screen.getByText(/Nothing to review so far/)).toBeVisible();
  const live = within(screen.getByRole("region", { name: "In progress" }));
  expect(live.getAllByRole("listitem")).toHaveLength(2);
  expect(live.getByText("Pass")).toBeVisible();
  expect(live.getByText("Running")).toBeVisible();
  await userEvent.setup().click(live.getByRole("button", { name: "Watch sessions" }));
  expect(screen.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
});
