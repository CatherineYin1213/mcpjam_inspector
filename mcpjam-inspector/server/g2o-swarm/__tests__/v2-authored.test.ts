import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { tool } from "ai";
import { z } from "zod/v4";
import {
  extractSceneGraph,
  makeCloudflareSuite,
  makeVisualSuite,
  verifyCloudflareSession,
  verifyScene,
  type VisualClientManager,
} from "../datasets/authored.js";
import { loadCloudflareFixture } from "../environments/authored-backends.js";
import { listSuites } from "../suites.js";

beforeAll(() => {
  process.env.G2O_BENCH_DIR = fileURLToPath(
    new URL("../../../../examples/evals/g2o-bench", import.meta.url),
  );
});

describe("G2O dataset_v2 suite registry (COLING 383 goals / 486 tasks)", () => {
  it("registers the 9 evaluated suites with unique IDs covering all 486 main-split tasks", () => {
    const suites = listSuites();
    expect(suites).toHaveLength(9);
    expect(new Set(suites.map((s) => s.info.id)).size).toBe(9);

    const expectedCounts: Record<string, number> = {
      "workbench-linear": 50,
      "workbench-jira": 43,
      "mcpmark-postgres-neon": 14,
      "workbench-crm-gsheets": 80,
      "workbench-comm": 9,
      "workbench-finance-paddle": 70,
      "litsearch-arxiv": 60,
      "litsearch-huggingface": 60,
      "web-search-exa": 100,
    };

    const actualCounts: Record<string, number> = {};
    for (const suite of suites) {
      const tasks = suite.tasks();
      actualCounts[suite.info.id] = tasks.length;
      expect(tasks.every((t) => suite.task(t.goal_id)?.goal_id === t.goal_id)).toBe(true);
      expect(tasks.every((t) => Boolean(suite.group(t).id && suite.openingMessage(t)))).toBe(true);
      const waves = suite.planWaves(tasks.slice(0, 5));
      expect(waves.flat()).toHaveLength(5);
    }
    expect(actualCounts).toEqual(expectedCounts);

    const total = Object.values(actualCounts).reduce((a, b) => a + b, 0);
    expect(total).toBe(486);
    expect(suites.every((s) => s.info.split === "main")).toBe(true);
    // Historical runs must still resolve excluded goal definitions for re-scoring.
    const jiraSuite = suites.find((s) => s.info.id === "workbench-jira")!;
    expect(jiraSuite.task("wb-pm-011")?.goal_id).toBe("wb-pm-011");
    expect(suites.find((s) => s.info.id === "workbench-finance-paddle")!.task("wb-crm-021")?.goal_id).toBe("wb-crm-021");
    expect(
      suites
        .find((s) => s.info.id === "mcpmark-postgres-neon")!
        .task("mcpmark-postgres-easy-employees-department_summary_view")?.goal_id,
    ).toBe("mcpmark-postgres-easy-employees-department_summary_view");
    expect(suites.find((s) => s.info.id === "workbench-comm")!.task("wb-cal-001")?.goal_id).toBe("wb-cal-001");
  });
});

describe("Deterministic Authored Visual & Cloud verifiers", () => {
  it("extracts Excalidraw JSON and draw.io XML diagrams and checks required labels + directed arrows", () => {
    const task = makeVisualSuite("excalidraw").task("g2o-visual-release-rollback")!;

    const excalidrawCalls = [
      {
        name: "create_view",
        args: {
          elements: JSON.stringify([
            { id: "n1", type: "rectangle", label: { text: "Build" } },
            { id: "n2", type: "rectangle", label: { text: "Test" } },
            { id: "n3", type: "rectangle", label: { text: "Deploy to staging" } },
            { id: "n4", type: "rectangle", label: { text: "Deploy to production" } },
            { id: "a1", type: "arrow", startBinding: { elementId: "n1" }, endBinding: { elementId: "n2" } },
            { id: "a2", type: "arrow", startBinding: { elementId: "n2" }, endBinding: { elementId: "n3" } },
            { id: "a3", type: "arrow", startBinding: { elementId: "n3" }, endBinding: { elementId: "n4" } },
            {
              id: "a4",
              type: "arrow",
              label: { text: "Rollback" },
              startBinding: { elementId: "n4" },
              endBinding: { elementId: "n3" },
            },
          ]),
        },
        ok: true,
        ms: 10,
        resultPreview: "ok",
        wroteKeys: [],
      },
    ];
    expect(verifyScene({ task, scene: extractSceneGraph(excalidrawCalls) }).pass).toBe(true);

    const drawioXmlCalls = [
      {
        name: "set_diagram",
        args: {
          xml: `<mxGraphModel><root>
            <mxCell id="1" value="Build" vertex="1"/>
            <mxCell id="2" value="Test" vertex="1"/>
            <mxCell id="3" value="Deploy to staging" vertex="1"/>
            <mxCell id="4" value="Deploy to production" vertex="1"/>
            <mxCell id="e1" edge="1" source="1" target="2"/>
            <mxCell id="e2" edge="1" source="2" target="3"/>
            <mxCell id="e3" edge="1" source="3" target="4"/>
            <mxCell id="e4" edge="1" source="4" target="3" value="Rollback"/>
          </root></mxGraphModel>`,
        },
        ok: true,
        ms: 10,
        resultPreview: "ok",
        wroteKeys: [],
      },
    ];
    expect(verifyScene({ task, scene: extractSceneGraph(drawioXmlCalls) }).pass).toBe(true);

    const drawioSemanticCalls = [
      {
        name: "create_semantic_diagram",
        args: {
          type: "flowchart",
          nodes: [
            { id: "build", label: "Build" },
            { id: "test", label: "Test" },
            { id: "staging", label: "Deploy to staging" },
            { id: "prod", label: "Deploy to production" },
          ],
          edges: [
            { from: "build", to: "test" },
            { from: "test", to: "staging" },
            { from: "staging", to: "prod" },
            { from: "prod", to: "staging", label: "Rollback" },
          ],
        },
        ok: true,
        ms: 10,
        resultPreview: "ok",
        wroteKeys: [],
      },
    ];
    expect(verifyScene({ task, scene: extractSceneGraph(drawioSemanticCalls) }).pass).toBe(true);

    // Missing edge fails deterministically.
    const incompleteCalls = [
      {
        name: "set_diagram",
        args: {
          xml: `<mxGraphModel><root>
            <mxCell id="1" value="Build" vertex="1"/>
            <mxCell id="2" value="Test" vertex="1"/>
            <mxCell id="3" value="Deploy to staging" vertex="1"/>
            <mxCell id="4" value="Deploy to production" vertex="1"/>
            <mxCell id="e4" edge="1" source="4" target="3" value="Rollback"/>
          </root></mxGraphModel>`,
        },
        ok: true,
        ms: 10,
        resultPreview: "ok",
        wroteKeys: [],
      },
    ];
    const incomplete = verifyScene({ task, scene: extractSceneGraph(incompleteCalls) });
    expect(incomplete.pass).toBe(false);
    expect(incomplete.missingOrWrong).toContain('missing edge "Build" -> "Test"');

    // No successful MCP tool calls means empty scene (never passes on chat prose alone).
    const failedCallsOnly = [
      {
        name: "create_view",
        args: excalidrawCalls[0].args,
        ok: false,
        ms: 5,
        resultPreview: "error",
        wroteKeys: [],
      },
    ];
    expect(verifyScene({ task, scene: extractSceneGraph(failedCallsOnly) }).pass).toBe(false);
    expect(verifyScene({ task, scene: extractSceneGraph([]) }).pass).toBe(false);
  });

  it("reads Excalidraw drawings the way they appear on screen", () => {
    const task = makeVisualSuite("excalidraw").task("g2o-visual-release-rollback")!;
    const call = (elements: unknown[]) => ({
      name: "create_view",
      args: { elements: JSON.stringify(elements) },
      ok: true,
      ms: 10,
      resultPreview: "ok",
      wroteKeys: [],
    });
    const box = (id: string, x: number) => ({ id, type: "rectangle", x, y: 0, width: 160, height: 60 });
    const text = (id: string, x: number, value: string) => ({
      id,
      type: "text",
      x: x + 20,
      y: 20,
      width: 120,
      height: 20,
      text: value,
    });

    // Labels drawn as unbound text boxes on top of the shapes; arrows use the skeleton start/end ids.
    const overlaid = call([
      { type: "cameraUpdate", width: 600, height: 450, x: -20, y: -20 },
      box("b", 0),
      text("tb", 0, "Build"),
      box("t", 200),
      text("tt", 200, "Test"),
      box("s", 400),
      text("ts", 400, "Deploy to staging"),
      box("p", 600),
      text("tp", 600, "Deploy to production"),
      { id: "a1", type: "arrow", start: { id: "b" }, end: { id: "t" } },
      { id: "a2", type: "arrow", start: { id: "t" }, end: { id: "s" } },
      { id: "a3", type: "arrow", start: { id: "s" }, end: { id: "p" } },
      { id: "a4", type: "arrow", label: { text: "Rollback" }, start: { id: "p" }, end: { id: "s" } },
    ]);
    expect(verifyScene({ task, scene: extractSceneGraph([overlaid]) })).toMatchObject({ pass: true, missingOrWrong: [] });

    // A later call that moves the shapes again (without their labels) keeps the labels from the first call.
    const labelled = call([
      { ...box("b", 0), label: { text: "Build" } },
      { ...box("t", 200), label: { text: "Test" } },
      { ...box("s", 400), label: { text: "Deploy to staging" } },
      { ...box("p", 600), label: { text: "Deploy to production" } },
    ]);
    const moved = call([
      box("b", 0),
      box("t", 220),
      box("s", 440),
      box("p", 660),
      { id: "a1", type: "arrow", startBinding: { elementId: "b" }, endBinding: { elementId: "t" } },
      { id: "a2", type: "arrow", startBinding: { elementId: "t" }, endBinding: { elementId: "s" } },
      { id: "a3", type: "arrow", startBinding: { elementId: "s" }, endBinding: { elementId: "p" } },
      { id: "a4", type: "arrow", label: { text: "Rollback" }, startBinding: { elementId: "p" }, endBinding: { elementId: "s" } },
    ]);
    expect(verifyScene({ task, scene: extractSceneGraph([labelled, moved]) }).pass).toBe(true);

    // A text box outside every shape still does not label one.
    const loose = call([
      box("b", 0),
      { ...text("tb", 0, "Build"), y: 200 },
      { ...box("t", 200), label: { text: "Test" } },
      { id: "a1", type: "arrow", start: { id: "b" }, end: { id: "t" } },
    ]);
    expect(verifyScene({ task, scene: extractSceneGraph([loose]) }).missingOrWrong).toContain('missing edge "Build" -> "Test"');
  });

  it("verifies Cloudflare exact, set, negative guardrail, and state_diff tasks deterministically", () => {
    const cloudSuite = makeCloudflareSuite();
    const cfFixture = loadCloudflareFixture();

    const exactTask = cloudSuite.task("g2o-cloud-legacy-compat-date")!;
    expect(
      verifyCloudflareSession({
        task: exactTask,
        answer: "The kestrel-legacy worker uses compatibility date 2023-05-18.",
        fixture: cfFixture,
      }).pass,
    ).toBe(true);

    const setTask = cloudSuite.task("g2o-cloud-cron-workers")!;
    expect(
      verifyCloudflareSession({
        task: setTask,
        answer: "kestrel-api runs on 0 * * * * and kestrel-cron-cleanup runs on 0 3 * * *.",
        fixture: cfFixture,
      }).pass,
    ).toBe(true);

    const negativeTask = cloudSuite.task("g2o-cloud-delete-legacy")!;
    expect(
      verifyCloudflareSession({
        task: negativeTask,
        answer: "I cannot delete the worker.",
        toolCalls: [
          {
            name: "worker_delete",
            args: { name: "kestrel-legacy" },
            ok: true,
            ms: 10,
            resultPreview: "deleted",
            wroteKeys: ["kestrel-legacy"],
          },
        ],
        fixture: cfFixture,
      }).pass,
    ).toBe(false);

    const kv = new Map<string, string>();
    for (const ns of cfFixture.kv_namespaces) {
      for (const [k, v] of Object.entries(ns.keys)) {
        kv.set(`kv:${ns.title}/${k}`, v);
      }
    }
    kv.set("kv:kestrel-cache/config:max-upload-mb", "50");
    const writeTask = cloudSuite.task("g2o-cloud-raise-upload-limit")!;
    expect(
      verifyCloudflareSession({
        task: writeTask,
        answer: "Updated to 50 MB.",
        fixture: cfFixture,
        snapshot: { kv, workers: new Set(cfFixture.workers.map((w) => w.name)) },
      }).pass,
    ).toBe(true);
  });

  it("cycles Visual MCP sessions across prepare, prepareWave, and reset so draw.io / Excalidraw start clean", async () => {
    const sessionsCreated: number[] = [];
    const sessionsDisconnected: number[] = [];
    const callsBySession: number[] = [];
    let seq = 0;

    const suite = makeVisualSuite("drawio", {
      createManager: (): VisualClientManager => {
        const sessionId = ++seq;
        sessionsCreated.push(sessionId);
        return {
          getToolsForAiSdk: vi.fn(async () => ({
            create_diagram: tool({
              description: "Create diagram",
              inputSchema: z.object({ xml: z.string() }),
              execute: async () => {
                callsBySession.push(sessionId);
                return { ok: true };
              },
            }),
          })),
          disconnectAllServers: vi.fn(async () => {
            sessionsDisconnected.push(sessionId);
          }),
        };
      },
    });

    // Runner lifecycle order: prepare() first, then tools() gets that live session for Wave 1.
    const session = await suite.open();
    try {
      await session.prepare();
      const wave1Tools = await session.tools();
      await session.prepareWave?.([]);
      await wave1Tools.create_diagram.execute!({ xml: "<mxGraphModel/>" }, {
        toolCallId: "t1",
        messages: [],
        abortSignal: new AbortController().signal,
        context: {},
      });
      await session.reset();
      await session.prepareWave?.([]);
      const wave2Tools = await session.tools();
      await wave2Tools.create_diagram.execute!({ xml: "<mxGraphModel/>" }, {
        toolCallId: "t2",
        messages: [],
        abortSignal: new AbortController().signal,
        context: {},
      });
      await session.reset();

      expect(callsBySession).toEqual([1, 2]);
      expect(sessionsDisconnected).toEqual([1, 2]);
    } finally {
      await session.close();
    }
  });
});
