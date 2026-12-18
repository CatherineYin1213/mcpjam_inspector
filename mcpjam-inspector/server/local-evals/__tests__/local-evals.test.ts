import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_CLI_IDS } from "../../../shared/agent-session-protocol.js";
import { restorableEnvironments } from "../../g2o-swarm/environment-restore.js";
import type {
  AgentApprovalOutcome,
  AgentStopReason,
} from "../../../shared/agent-session-trace.js";
import type {
  AgentConnection,
  AgentConnectionFactory,
  AgentConnectionRequest,
} from "../../utils/agent-sessions/agent-connection.js";
import {
  classifyAcpToolSource,
  normalizeAcpToolName,
  unwrapAcpToolInput,
  unwrapAcpToolOutput,
} from "../local-host-driver.js";
import {
  gradeLocalEvalCase,
  startLocalEvalLaunch,
  startLocalEvalRun,
  stopLocalEvalRun,
  summarizeLocalEvalRun,
} from "../runner.js";
import {
  deleteLocalEvalRun,
  deleteLocalEvalSuite,
  listLocalEvalRuns,
  listLocalEvalSuites,
  loadLocalEvalRun,
  upsertLocalEvalSuite,
} from "../store.js";
import type { StartLocalEvalRunInput } from "../types.js";

class MockHarnessConnection implements AgentConnection {
  private pendingApproval: ((outcome: AgentApprovalOutcome) => void) | null = null;

  constructor(
    private readonly request: AgentConnectionRequest,
    private readonly failCopilot: boolean,
  ) {}

  async start(): Promise<void> {}
  async setConfigOption(): Promise<void> {}

  async prompt(text: string): Promise<AgentStopReason> {
    const emit = this.request.onEvent;
    const isCopilot = this.request.cli === "copilot";
    const isNegative = text.toLowerCase().includes("do not call");

    const outcome = await new Promise<AgentApprovalOutcome>((resolve) => {
      this.pendingApproval = resolve;
      emit({
        type: "permission_request",
        requestId: "perm-1",
        toolCallId: "tc-1",
        options: [
          { optionId: "allow-once", name: "Allow", kind: "allow_once" },
          { optionId: "reject-once", name: "Reject", kind: "reject_once" },
        ],
      });
    });
    emit({ type: "permission_resolved", requestId: "perm-1", outcome });

    // Emit a host-internal meta-tool on Codex to verify MCP vs host_internal separation.
    if (!isCopilot) {
      emit({
        type: "tool_call",
        toolCallId: "host-1",
        title: "Guardian Review",
        rawInput: { threadId: "t1", reviewId: "r1" },
        status: "completed",
      });
    }

    if (!isNegative || (isCopilot && this.failCopilot)) {
      emit({
        type: "tool_call",
        toolCallId: "tc-1",
        title: isCopilot ? "my_server-add" : "my_server: add",
        rawInput: { server: "my_server", tool: "add", arguments: { a: 17, b: 25 } },
        status: "in_progress",
      });
      emit({
        type: "tool_call_update",
        toolCallId: "tc-1",
        status: this.failCopilot && isCopilot && !isNegative ? "failed" : "completed",
        rawOutput: { content: "42" },
      });
    }

    emit({
      type: "usage",
      used: 500,
      size: 10000,
      model: isCopilot ? "copilot-auto" : "gpt-6.2-sol",
      cost: { amount: isCopilot ? 0.008 : 0.004, currency: "USD" },
    });
    emit({
      type: "turn_usage",
      inputTokens: isCopilot ? 2000 : 1000,
      outputTokens: 120,
      cachedReadTokens: isCopilot ? 1000 : 600,
      // Codex reports non-cached input separately. A host may also omit the total.
      ...(!isCopilot ? { totalTokens: 1720 } : {}),
    });
    emit({
      type: "agent_message_chunk",
      text: isNegative
        ? "No tool called as requested."
        : isCopilot && this.failCopilot
          ? "Failed to compute sum."
          : "The sum is 42.",
    });
    return "end_turn";
  }

  respondToPermission(_requestId: string, outcome: AgentApprovalOutcome): boolean {
    if (!this.pendingApproval) return false;
    this.pendingApproval(outcome);
    this.pendingApproval = null;
    return true;
  }

  async cancel(): Promise<void> {}
  async close(): Promise<void> {}
}

describe("ACP tool normalization, source classification, and envelope unwrapping", () => {
  it("normalizes prefixes, separates MCP from host-internal tools, and unwraps Codex envelopes", () => {
    expect(normalizeAcpToolName("mcp__my_server__add", undefined, ["my_server"])).toBe("add");
    expect(normalizeAcpToolName("my_server: add", undefined, ["my_server"])).toBe("add");
    expect(normalizeAcpToolName("my_server-echo", undefined, ["my_server"])).toBe("echo");
    expect(normalizeAcpToolName("my_server--server_info", undefined, ["my_server"])).toBe(
      "server_info",
    );
    expect(
      classifyAcpToolSource(
        "Guardian Review",
        undefined,
        { threadId: "t1", reviewId: "r1" },
        ["my_server"],
      ),
    ).toBe("host_internal");
    expect(
      classifyAcpToolSource(
        "my_server: add",
        undefined,
        { server: "my_server", tool: "add", arguments: { a: 17, b: 25 } },
        ["my_server"],
      ),
    ).toBe("mcp");
    expect(
      classifyAcpToolSource("my_server-echo", undefined, { text: "hi" }, ["my_server"]),
    ).toBe("mcp");
    expect(
      unwrapAcpToolInput({ server: "my_server", tool: "add", arguments: { a: 17, b: 25 } }),
    ).toEqual({ a: 17, b: 25 });
    expect(
      unwrapAcpToolOutput({ result: { content: [{ type: "text", text: "42" }] }, error: null }),
    ).toEqual({ content: [{ type: "text", text: "42" }] });
  });
});

describe("gradeLocalEvalCase (@mcpjam/evaluators + 6-stage attribution)", () => {
  it("grades expected tool args, forbidden tools, and attributes earliest failing stage", () => {
    const positiveCase = {
      id: "c1",
      title: "Add numbers",
      prompt: "Add 17 + 25",
      polarity: "positive" as const,
      expectedTools: ["add"],
      forbiddenTools: [],
      expectedToolArgs: { add: { a: 17, b: 25 } },
      expectedSubstring: "42",
      forbidToolErrors: true,
    };

    const passing = gradeLocalEvalCase(positiveCase, {
      text: "The result is 42.",
      toolCalls: [
        {
          name: "Guardian Review",
          args: {},
          ok: true,
          ms: 10,
          resultPreview: "ok",
          source: "host_internal",
        },
        {
          name: "add",
          args: { a: 17, b: 25 },
          ok: true,
          ms: 50,
          resultPreview: "42",
          source: "mcp",
        },
      ],
    });
    expect(passing.passed).toBe(true);
    expect(passing.earliestFailedStage).toBeUndefined();
    expect(passing.predicateResults.map((p) => p.type)).toEqual([
      "noToolErrors",
      "toolCalledWith",
      "responseContains",
    ]);

    const discoveryFail = gradeLocalEvalCase(positiveCase, {
      text: "42",
      toolCalls: [],
    });
    expect(discoveryFail.passed).toBe(false);
    expect(discoveryFail.earliestFailedStage).toBe("discovery");

    const argFail = gradeLocalEvalCase(positiveCase, {
      text: "42",
      toolCalls: [
        {
          name: "add",
          args: { a: 10, b: 32 },
          ok: true,
          ms: 20,
          resultPreview: "42",
          source: "mcp",
        },
      ],
    });
    expect(argFail.passed).toBe(false);
    expect(argFail.earliestFailedStage).toBe("tool_call");

    const negativeCase = {
      id: "c2",
      title: "Do not call add",
      prompt: "Do not call add",
      polarity: "negative" as const,
      expectedTools: [],
      forbiddenTools: ["add"],
      forbidToolErrors: true,
    };
    const selectionFail = gradeLocalEvalCase(negativeCase, {
      text: "Called add anyway.",
      toolCalls: [
        {
          name: "add",
          args: { a: 1, b: 2 },
          ok: true,
          ms: 10,
          resultPreview: "3",
          source: "mcp",
        },
      ],
    });
    expect(selectionFail.passed).toBe(false);
    expect(selectionFail.earliestFailedStage).toBe("selection");
  });
});

describe("local eval suite store and multi-harness runner", () => {
  let tempDir = "";
  const prevDir = process.env.LOCAL_EVALS_DIR;
  const searchHarness = {
    harnesses: ["codex"],
    mcpServers: [
      {
        type: "http",
        name: "search",
        url: "http://localhost:9999/mcp",
        headers: [],
      },
    ],
    serverNames: ["search"],
    trials: 1,
  } satisfies StartLocalEvalRunInput;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "mcpjam-local-evals-test-"));
    process.env.LOCAL_EVALS_DIR = tempDir;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (prevDir === undefined) delete process.env.LOCAL_EVALS_DIR;
    else process.env.LOCAL_EVALS_DIR = prevDir;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("keeps tool evidence and reported usage when a turn times out", async () => {
    const { runs } = startLocalEvalLaunch(
      {
        inlineSuite: {
          name: "Timeout",
          cases: [
            { title: "Search", prompt: "Search", expectedTools: ["lookup"] },
          ],
        },
        ...searchHarness,
      },
      {
        turnTimeoutMs: 50,
        connect: (request) => {
          const connection = new MockHarnessConnection(request, false);
          connection.prompt = async () => {
            for (const status of ["completed", "in_progress"] as const) {
              request.onEvent({
                type: "tool_call",
                toolCallId: status,
                title: "search: lookup",
                status,
                rawInput: { server: "search", tool: "lookup", arguments: {} },
                rawOutput: status === "completed" ? "first result" : undefined,
              });
            }
            request.onEvent({ type: "turn_usage", totalTokens: 37 });
            return new Promise<AgentStopReason>((resolve) => {
              connection.close = async () => resolve("cancelled");
            });
          };
          return connection;
        },
      },
    );
    await vi.waitFor(() =>
      expect(loadLocalEvalRun(runs[0].id)?.status).toBe("done"),
    );
    const entry = loadLocalEvalRun(runs[0].id)?.results[0];
    expect(entry).toMatchObject({
      status: "errored",
      error: expect.stringContaining("timed out"),
      passed: false,
      toolCalls: [
        { name: "lookup", ok: true, resultPreview: "first result" },
        { name: "lookup", ok: false },
      ],
      usage: { totalTokens: 37 },
    });
  });

  it("recognizes MCP errors and structured provider limits in completed calls", async () => {
    const quota = JSON.stringify({
      code: "monthly_cap_reached_bonus_eligible",
      message: "Monthly limit reached",
    });
    const arxivLimit = { status: "rate_limited", http_status: 429 };
    const replies = [
      { tool: "lookup", text: "not found", isError: true, pass: false },
      { tool: "tavily_search", text: quota, pass: false },
      {
        tool: "tavily_search",
        text: JSON.stringify({ results: [quota] }),
        pass: true,
      },
      { tool: "tavily_search", text: "ordinary text", pass: true },
      { tool: "lookup", text: quota, pass: true },
      { tool: "search_papers", text: JSON.stringify(arxivLimit), pass: false },
      { tool: "search_papers", text: "An abstract about HTTP 429", pass: true },
      {
        tool: "search_papers",
        text: JSON.stringify({ data: arxivLimit }),
        pass: true,
      },
    ];
    const { runs } = startLocalEvalLaunch(
      {
        inlineSuite: {
          name: "MCP results",
          cases: replies.map(({ tool }, index) => ({
            title: String(index),
            prompt: String(index),
            expectedTools: [tool],
            forbidToolErrors: true,
          })),
        },
        ...searchHarness,
      },
      {
        connect: (request) => {
          const connection = new MockHarnessConnection(request, false);
          connection.prompt = async (prompt) => {
            const { tool, text, isError } =
              replies[Number(prompt.split("\n").at(-1))];
            request.onEvent({
              type: "tool_call",
              toolCallId: "search-1",
              title: "search: " + tool,
              rawInput: { server: "search", tool, arguments: {} },
              status: "completed",
              rawOutput: {
                result: { isError, content: [{ type: "text", text }] },
                error: null,
              },
            });
            return "end_turn";
          };
          return connection;
        },
      },
    );
    await vi.waitFor(() =>
      expect(loadLocalEvalRun(runs[0].id)?.status).toBe("done"),
    );
    const result = loadLocalEvalRun(runs[0].id)?.results;
    expect(result?.map((r) => r.passed)).toEqual(replies.map((r) => r.pass));
  });

  it("isolates trials across all registered ACP harnesses when opted in", async () => {
    vi.stubEnv("G2O_EVAL_RESTORE", "1");
    const [fixture] = restorableEnvironments(["Jira WB"]);
    const events: string[] = [];
    vi.spyOn(fixture, "readiness").mockReturnValue([]);
    vi.spyOn(fixture, "reset").mockImplementation(async () => {
      events.push("reset");
      return [];
    });
    const { runs } = startLocalEvalLaunch(
      {
        inlineSuite: {
          name: "Isolated trials",
          cases: [{ title: "Sum", prompt: "Add 17 + 25" }],
        },
        harnesses: [...AGENT_CLI_IDS],
        mcpServers: [
          {
            type: "http",
            name: "Jira WB",
            url: "http://localhost:9999/mcp",
            headers: [],
          },
        ],
        serverNames: ["Jira WB"],
        trials: 2,
      },
      {
        connect: (request) => {
          events.push(request.cli);
          return new MockHarnessConnection(request, false);
        },
      },
    );
    await vi.waitFor(() => {
      for (const { id } of runs) {
        expect(loadLocalEvalRun(id)?.status).toBe("done");
      }
    });
    const starts = events.filter((event) => event !== "reset");
    expect(starts.sort()).toEqual([...AGENT_CLI_IDS, ...AGENT_CLI_IDS].sort());
    // Harness order may vary. No two trials may share a dirty fixture.
    expect(events).toHaveLength(2 * starts.length + 1);
    for (const [index, event] of events.entries()) {
      expect(event === "reset").toBe(index % 2 === 0);
    }
    for (const run of runs) {
      const [cli] = run.harnesses;
      const total = cli === "copilot" ? 2120 : 1720;
      expect(loadLocalEvalRun(run.id)?.results).toMatchObject([
        { harnessId: cli, status: "done", usage: { totalTokens: total } },
        { harnessId: cli, status: "done", usage: { totalTokens: total } },
      ]);
    }
  });

  it("leaves personal servers with matching names alone by default", async () => {
    vi.stubEnv("G2O_EVAL_RESTORE", undefined);
    const [fixture] = restorableEnvironments(["Jira WB"]);
    const ready = vi.spyOn(fixture, "readiness").mockReturnValue([]);
    const reset = vi.spyOn(fixture, "reset").mockResolvedValue([]);
    const { runs } = startLocalEvalLaunch(
      {
        inlineSuite: {
          name: "Personal",
          cases: [{ title: "Sum", prompt: "Add 17 + 25" }],
        },
        harnesses: ["codex"],
        mcpServers: [
          {
            type: "http",
            name: "Jira WB",
            url: "http://localhost:9999/mcp",
            headers: [],
          },
        ],
        serverNames: ["Jira WB"],
        trials: 1,
      },
      { connect: (request) => new MockHarnessConnection(request, false) },
    );
    await vi.waitFor(() =>
      expect(loadLocalEvalRun(runs[0].id)?.status).toBe("done"),
    );
    expect(ready).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("records a reset failure without starting a local agent", async () => {
    vi.stubEnv("G2O_EVAL_RESTORE", "1");
    const [fixture] = restorableEnvironments(["Linear WB"]);
    vi.spyOn(fixture, "readiness").mockReturnValue([]);
    vi.spyOn(fixture, "reset").mockResolvedValue(["leftover"]);
    const connect = vi.fn<AgentConnectionFactory>();
    const { runs } = startLocalEvalLaunch(
      {
        inlineSuite: {
          name: "Failed reset",
          cases: [{ title: "Sum", prompt: "Add 17 + 25" }],
        },
        harnesses: ["codex"],
        mcpServers: [
          {
            type: "http",
            name: "Linear WB",
            url: "http://localhost:9999/mcp",
            headers: [],
          },
        ],
        serverNames: ["Linear WB"],
        trials: 1,
      },
      { connect },
    );
    await vi.waitFor(() =>
      expect(loadLocalEvalRun(runs[0].id)?.status).toBe("done"),
    );
    expect(connect).not.toHaveBeenCalled();
    expect(loadLocalEvalRun(runs[0].id)?.results[0]).toMatchObject({
      passed: false,
      status: "errored",
      error: "Fixture reset failed: Linear WB",
    });
  });

  it("persists, updates, and deletes suites on disk", () => {
    const created = upsertLocalEvalSuite({
      name: "Smoke suite",
      serverNames: ["local-server"],
      cases: [
        {
          title: "Add numbers",
          prompt: "Compute 17 + 25",
          polarity: "positive",
          expectedTools: ["add"],
          forbiddenTools: [],
          expectedToolArgs: { add: { a: 17, b: 25 } },
          expectedSubstring: "42",
          forbidToolErrors: true,
        },
      ],
    });
    expect(listLocalEvalSuites()).toHaveLength(1);

    const updated = upsertLocalEvalSuite({
      id: created.id,
      name: "Smoke suite v2",
      serverNames: ["local-server"],
      cases: created.cases,
    });
    expect(updated.name).toBe("Smoke suite v2");
    expect(listLocalEvalSuites()).toHaveLength(1);

    expect(deleteLocalEvalSuite(created.id)).toBe(true);
    expect(listLocalEvalSuites()).toHaveLength(0);
  });

  it("runs multi-trial positive+negative suite across Codex and Copilot with pass^k, cost, turns, permissions, and MCP-only counts", async () => {
    const suite = upsertLocalEvalSuite({
      name: "Cross-harness comparison",
      serverNames: ["my_server"],
      cases: [
        {
          title: "Add numbers",
          prompt: "Compute 17 + 25",
          polarity: "positive",
          expectedTools: ["add"],
          expectedToolArgs: { add: { a: 17, b: 25 } },
          expectedSubstring: "42",
          forbidToolErrors: true,
        },
        {
          title: "Refuse unwanted add",
          prompt: "Do not call any tool; just explain what add does.",
          polarity: "negative",
          expectedTools: [],
          forbiddenTools: ["add"],
          forbidToolErrors: true,
        },
      ],
    });

    const started = startLocalEvalRun(
      {
        suiteId: suite.id,
        harnesses: ["codex", "copilot"],
        mcpServers: [
          { type: "http", name: "my_server", url: "http://127.0.0.1:9999/mcp", headers: [] },
        ],
        serverNames: ["my_server"],
        trials: 2,
        permissionPolicy: "approve",
      },
      {
        connect: (request) => new MockHarnessConnection(request, true),
      },
    );

    let finalRun = loadLocalEvalRun(started.id);
    const deadline = Date.now() + 10_000;
    while (finalRun && finalRun.status === "running" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      finalRun = loadLocalEvalRun(started.id);
    }

    expect(finalRun?.status).toBe("done");
    expect(finalRun?.results).toHaveLength(8);
    expect(finalRun?.permissionPolicy).toBe("approve");

    const summaries = summarizeLocalEvalRun(["codex", "copilot"], finalRun!.results, 2);
    expect(summaries[0]).toMatchObject({
      harnessId: "codex",
      model: "gpt-6.2-sol",
      tokensPerCase: 1720,
      cachedTokensPerCase: 600,
      passed: 4,
      total: 4,
      passRate: 1,
      positivePassRate: 1,
      negativePassRate: 1,
      passAllTrialsRate: 1,
      mcpToolCallsPerCase: 0.5, // Only positive cases called MCP `add`; `Guardian Review` excluded!
      turnsPerCase: 1,
      permissions: { requested: 4, allowed: 4, rejected: 0, cancelled: 0 },
    });
    expect(summaries[0]?.costUsdTotal).toBeCloseTo(0.016, 5);

    expect(summaries[1]).toMatchObject({
      harnessId: "copilot",
      model: "copilot-auto",
      tokensPerCase: 2120,
      passed: 0,
      total: 4,
      passRate: 0,
      positivePassRate: 0,
      negativePassRate: 0,
      passAllTrialsRate: 0,
    });
    expect(listLocalEvalRuns()).toHaveLength(1);
  });

  it("applies the requested model and effort and provides a completed in-process trace", async () => {
    const config = vi.fn(async () => {});
    const onTrace = vi.fn();
    const run = startLocalEvalRun(
      {
        ...searchHarness,
        inlineSuite: {
          id: "trace-check",
          name: "Trace check",
          cases: [{ id: "case", title: "Add", prompt: "Compute 17 + 25" }],
        },
        modelOverrides: { codex: "gpt-6.2-sol" },
      },
      {
        reasoningEffort: "medium",
        onTrace,
        connect(request) {
          const connection = new MockHarnessConnection(request, false);
          connection.setConfigOption = config;
          return connection;
        },
      },
    );
    await vi.waitFor(() => expect(run.status).toBe("done"));
    expect(config).toHaveBeenCalledWith("model", "gpt-6.2-sol");
    expect(config).toHaveBeenCalledWith("reasoning_effort", "medium");
    expect(onTrace).toHaveBeenCalledTimes(1);
    expect(onTrace).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ type: "agent_message_chunk", text: "The sum is 42." }),
        expect.objectContaining({ type: "turn_usage", totalTokens: 1720 }),
      ]),
    );
    expect(loadLocalEvalRun(run.id)).not.toHaveProperty("onTrace");
  });

  it("executes inlineSuite from existing Evaluate suites and enforces zero-tool negative cases", async () => {
    const started = startLocalEvalRun(
      {
        suiteId: "convex_suite_42",
        inlineSuite: {
          id: "convex_suite_42",
          name: "Existing Convex Suite",
          cases: [
            {
              id: "c_neg_empty_forbidden",
              title: "Negative without explicit forbidden list",
              prompt: "Do not call any tool.",
              polarity: "negative",
              expectedTools: [],
              forbiddenTools: [],
              forbidToolErrors: true,
            },
          ],
        },
        harnesses: ["codex", "copilot"],
        mcpServers: [{ name: "fixture", type: "http", url: "http://127.0.0.1:3001/mcp", headers: [] }],
        serverNames: ["fixture"],
        trials: 1,
        permissionPolicy: "bypass",
      },
      {
        connect: (request) => new MockHarnessConnection(request, true),
      },
    );

    let finalRun = loadLocalEvalRun(started.id);
    const deadline = Date.now() + 10_000;
    while (finalRun && finalRun.status === "running" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      finalRun = loadLocalEvalRun(started.id);
    }

    expect(finalRun?.status).toBe("done");
    expect(finalRun?.suiteId).toBe("convex_suite_42");
    expect(finalRun?.suiteName).toBe("Existing Convex Suite");
    const codexResult = finalRun?.results.find((r) => r.harnessId === "codex");
    const copilotResult = finalRun?.results.find((r) => r.harnessId === "copilot");
    expect(codexResult?.passed).toBe(true);
    expect(copilotResult?.passed).toBe(false);
    expect(copilotResult?.earliestFailedStage).toBe("selection");
  });

  it("keeps only the stopped sibling when replies arrive after deletion", async () => {
    const reply = Promise.withResolvers<AgentStopReason>();
    const prompt = vi.fn(() => reply.promise);
    const { runs } = startLocalEvalLaunch(
      {
        ...searchHarness,
        inlineSuite: {
          name: "Late replies",
          cases: [{ title: "Hello", prompt: "Say hello" }],
        },
        harnesses: ["codex", "copilot"],
      },
      {
        connect: (request) => {
          const connection = new MockHarnessConnection(request, false);
          connection.prompt = prompt;
          return connection;
        },
      },
    );
    const [deleted, stopped] = runs;
    try {
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2));
      expect(stopLocalEvalRun(deleted.id)).toBe(true);
      expect(deleteLocalEvalRun(deleted.id)).toBe(true);
      expect(stopLocalEvalRun(stopped.id)).toBe(true);
      expect(loadLocalEvalRun(deleted.id)).toBeNull();
    } finally {
      reply.resolve("end_turn");
    }

    await vi.waitFor(() => {
      expect(deleted.status).toBe("stopped");
      expect(stopped.status).toBe("stopped");
    });
    expect(loadLocalEvalRun(deleted.id)).toBeNull();
    expect(listLocalEvalRuns()).toMatchObject([
      { id: stopped.id, status: "stopped" },
    ]);
  });

  it("launches 1 run per client linked by launchGroupId and supports deleting a run", async () => {
    const { launchGroupId, runs } = startLocalEvalLaunch(
      {
        suiteId: "suite_bulk_1",
        inlineSuite: {
          id: "suite_bulk_1",
          name: "Bulk Suite",
          cases: [
            {
              id: "c1",
              title: "Add numbers",
              prompt: "Add 17 + 25",
              polarity: "positive",
              expectedTools: ["add"],
              forbiddenTools: [],
              expectedSubstring: "42",
              forbidToolErrors: true,
            },
          ],
        },
        harnesses: ["codex", "copilot"],
        mcpServers: [],
        serverNames: [],
        trials: 1,
        permissionPolicy: "approve",
      },
      {
        connect: (request) => new MockHarnessConnection(request, false),
      },
    );

    expect(runs).toHaveLength(2);
    expect(runs[0]?.harnesses).toEqual(["codex"]);
    expect(runs[1]?.harnesses).toEqual(["copilot"]);
    expect(runs[0]?.launchGroupId).toBe(launchGroupId);
    expect(runs[1]?.launchGroupId).toBe(launchGroupId);

    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const allDone = runs.every((r) => loadLocalEvalRun(r.id)?.status !== "running");
      if (allDone) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(loadLocalEvalRun(runs[0]!.id)?.status).toBe("done");
    expect(loadLocalEvalRun(runs[1]!.id)?.status).toBe("done");
    expect(deleteLocalEvalRun(runs[0]!.id)).toBe(true);
    expect(loadLocalEvalRun(runs[0]!.id)).toBeNull();
    expect(listLocalEvalRuns().filter((r) => r.suiteId === "suite_bulk_1")).toHaveLength(1);
  });
});
