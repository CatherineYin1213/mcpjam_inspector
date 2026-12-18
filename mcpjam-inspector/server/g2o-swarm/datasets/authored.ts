/**
 * Authored G2O suites (`split: authored`, kept out of main-split metrics):
 * Visual (`authored-excalidraw`, `authored-drawio` — 8 goals each) and Cloud
 * (`authored-cloudflare` — 8 goals). Graded deterministically via scene-graph
 * checks and exact/set/Cloudflare state-diff checks.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolSet } from "ai";
import {
  cloudflareBackend,
  drawioBackend,
  excalidrawBackend,
  loadCloudflareFixture,
  type CloudflareFixture,
  type CloudflareSnapshot,
} from "../environments/authored-backends.js";
import type { Suite, SuiteSession } from "../suite.js";
import type { CloudTruth, G2OTask, SceneTruth, ToolCallRecord, Verification } from "../types.js";
import { matchesStandardAnswer } from "./answer.js";
import { benchDir } from "./workbench.js";

export type ExtractedScene = {
  nodes: Array<{ id: string; labels: string[] }>;
  edges: Array<{ fromId: string; toId: string; label?: string }>;
  freeLabels: string[];
};

const normLabel = (text: string): string =>
  text.toLowerCase().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function decodeHtml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function emptyScene(): ExtractedScene {
  return { nodes: [], edges: [], freeLabels: [] };
}

/** Excalidraw MCP pseudo-elements that steer the view or the canvas, not shapes. */
const EXCALIDRAW_PSEUDO_TYPES = new Set(["cameraUpdate", "delete", "restoreCheckpoint"]);

type ExcalidrawEndpoint = { elementId?: unknown; id?: unknown } | undefined;
const endpointId = (value: unknown): string | undefined => {
  const endpoint = value as ExcalidrawEndpoint;
  const id = endpoint?.elementId ?? endpoint?.id;
  return typeof id === "string" ? id : undefined;
};

function parseExcalidrawElements(elements: unknown[], scene: ExtractedScene): void {
  const byId = new Map<string, { id: string; labels: string[]; x?: number; y?: number; w?: number; h?: number }>();
  const arrows: Array<{
    startId?: string;
    endId?: string;
    x?: number;
    y?: number;
    points?: Array<[number, number]>;
    label?: string;
  }> = [];

  // Text boxes drawn on top of a shape without being bound to it (no containerId).
  const overlays: Array<{ text: string; cx: number; cy: number }> = [];

  for (const raw of elements) {
    if (!raw || typeof raw !== "object") continue;
    const el = raw as Record<string, unknown>;
    const type = String(el.type ?? "");
    if (EXCALIDRAW_PSEUDO_TYPES.has(type)) continue;
    const id = String(el.id ?? `el_${byId.size}`);
    const labelObj = el.label as { text?: string } | undefined;
    const text = typeof el.text === "string" ? el.text : typeof labelObj?.text === "string" ? labelObj.text : "";

    if (type === "arrow" || type === "line") {
      // Saved scenes bind arrows with startBinding/endBinding; the element skeleton API uses start/end.
      arrows.push({
        startId: endpointId(el.startBinding) ?? endpointId(el.start),
        endId: endpointId(el.endBinding) ?? endpointId(el.end),
        x: typeof el.x === "number" ? el.x : undefined,
        y: typeof el.y === "number" ? el.y : undefined,
        points: Array.isArray(el.points) ? (el.points as Array<[number, number]>) : undefined,
        label: text || undefined,
      });
      if (text) scene.freeLabels.push(text);
      continue;
    }

    if (type === "text" && typeof el.containerId === "string") {
      const parent = byId.get(el.containerId);
      if (parent && text) parent.labels.push(text);
      else if (text) scene.freeLabels.push(text);
      continue;
    }
    if (type === "text" && text && typeof el.x === "number" && typeof el.y === "number") {
      const w = typeof el.width === "number" ? el.width : 0;
      const h = typeof el.height === "number" ? el.height : 0;
      overlays.push({ text, cx: el.x + w / 2, cy: el.y + h / 2 });
    }

    const node = {
      id,
      labels: text ? [text] : [],
      x: typeof el.x === "number" ? el.x : undefined,
      y: typeof el.y === "number" ? el.y : undefined,
      w: typeof el.width === "number" ? el.width : undefined,
      h: typeof el.height === "number" ? el.height : undefined,
    };
    byId.set(id, node);
  }

  for (const raw of elements) {
    if (!raw || typeof raw !== "object") continue;
    const el = raw as Record<string, unknown>;
    if (el.type === "text" && typeof el.containerId === "string" && typeof el.text === "string") {
      const parent = byId.get(el.containerId);
      if (parent && !parent.labels.includes(el.text)) parent.labels.push(el.text);
    }
  }

  // An unbound text box whose center lies inside a shape labels that shape, as it does on screen.
  for (const overlay of overlays) {
    for (const node of byId.values()) {
      if (node.x === undefined || node.y === undefined || !node.w || !node.h) continue;
      const inside =
        overlay.cx >= node.x && overlay.cx <= node.x + node.w && overlay.cy >= node.y && overlay.cy <= node.y + node.h;
      if (inside && !node.labels.includes(overlay.text)) node.labels.push(overlay.text);
    }
  }

  const nearestNode = (px: number, py: number): string | undefined => {
    let bestId: string | undefined;
    let bestDist = Infinity;
    for (const node of byId.values()) {
      if (node.x === undefined || node.y === undefined || node.labels.length === 0) continue;
      const cx = node.x + (node.w ?? 0) / 2;
      const cy = node.y + (node.h ?? 0) / 2;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = node.id;
      }
    }
    return bestDist <= 220 ? bestId : undefined;
  };

  for (const node of byId.values()) scene.nodes.push({ id: node.id, labels: node.labels });
  for (const arrow of arrows) {
    let fromId = arrow.startId;
    let toId = arrow.endId;
    if (!fromId && arrow.x !== undefined && arrow.y !== undefined && arrow.points?.length) {
      const p0 = arrow.points[0];
      fromId = nearestNode(arrow.x + (p0?.[0] ?? 0), arrow.y + (p0?.[1] ?? 0));
    }
    if (!toId && arrow.x !== undefined && arrow.y !== undefined && arrow.points?.length) {
      const pLast = arrow.points[arrow.points.length - 1];
      toId = nearestNode(arrow.x + (pLast?.[0] ?? 0), arrow.y + (pLast?.[1] ?? 0));
    }
    if (fromId && toId) scene.edges.push({ fromId, toId, label: arrow.label });
  }
}

function parseDrawioXml(xml: string, scene: ExtractedScene): void {
  const cellRe = /<mxCell\b([^>]*)\/?>/gi;
  const attr = (attrs: string, name: string): string | undefined => {
    const m = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(attrs);
    return m ? decodeHtml(m[1]) : undefined;
  };
  let m: RegExpExecArray | null;
  while ((m = cellRe.exec(xml)) !== null) {
    const attrs = m[1];
    const id = attr(attrs, "id");
    const value = attr(attrs, "value") ?? "";
    const isEdge = /\bedge="1"/i.test(attrs) || (attr(attrs, "source") && attr(attrs, "target"));
    const source = attr(attrs, "source");
    const target = attr(attrs, "target");
    if (isEdge && source && target) {
      scene.edges.push({ fromId: source, toId: target, label: value || undefined });
      if (value) scene.freeLabels.push(value);
    } else if (id && value) {
      scene.nodes.push({ id, labels: [value] });
    }
  }
}

function parseMermaidText(text: string, scene: ExtractedScene): void {
  const edgeRe =
    /([A-Za-z0-9_-]+)(?:\s*[\[\(\{<]+([^\]\)\}>]+)[\]\)\}>]+)?\s*--+(?:\|([^|]+)\|)?-->\s*([A-Za-z0-9_-]+)(?:\s*[\[\(\{<]+([^\]\)\}>]+)[\]\)\}>]+)?/g;
  const nodeMap = new Map<string, string[]>();
  const ensureNode = (id: string, label?: string) => {
    const existing = nodeMap.get(id) ?? [];
    if (label && !existing.includes(label)) existing.push(label);
    else if (!label && existing.length === 0) existing.push(id);
    nodeMap.set(id, existing);
  };
  let m: RegExpExecArray | null;
  while ((m = edgeRe.exec(text)) !== null) {
    ensureNode(m[1], m[2]);
    ensureNode(m[4], m[5]);
    if (m[3]) scene.freeLabels.push(m[3]);
    scene.edges.push({ fromId: m[1], toId: m[4], label: m[3] });
  }
  for (const [id, labels] of nodeMap) scene.nodes.push({ id, labels });
}

function parseSemanticGraph(rec: Record<string, unknown>, scene: ExtractedScene): void {
  const nodes = Array.isArray(rec.nodes) ? rec.nodes : [];
  const groups = Array.isArray(rec.groups) ? rec.groups : [];
  for (const raw of [...nodes, ...groups]) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    if (!id) continue;
    const labels = [item.label, item.sub, id].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    scene.nodes.push({ id, labels: [...new Set(labels)] });
  }
  const edges = Array.isArray(rec.edges) ? rec.edges : [];
  for (const raw of edges) {
    if (!raw || typeof raw !== "object") continue;
    const edge = raw as Record<string, unknown>;
    const fromId =
      typeof edge.from === "string"
        ? edge.from
        : typeof edge.source === "string"
          ? edge.source
          : "";
    const toId =
      typeof edge.to === "string"
        ? edge.to
        : typeof edge.target === "string"
          ? edge.target
          : "";
    if (!fromId || !toId) continue;
    const label = typeof edge.label === "string" && edge.label.trim() ? edge.label.trim() : undefined;
    if (label) scene.freeLabels.push(label);
    scene.edges.push({ fromId, toId, label });
  }
}

function parseJsonSafe(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (error) {
    return error instanceof Error ? { ok: false } : { ok: false };
  }
}

function scanValueForScene(value: unknown, scene: ExtractedScene): void {
  if (!value) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const parsed = parseJsonSafe(trimmed);
      if (parsed.ok) {
        scanValueForScene(parsed.value, scene);
        return;
      }
    }
    if (/<mxCell\b/i.test(trimmed)) parseDrawioXml(trimmed, scene);
    if (/--+.*?-->/.test(trimmed)) parseMermaidText(trimmed, scene);
    return;
  }
  if (Array.isArray(value)) {
    if (value.some((item) => item && typeof item === "object" && "type" in (item as object))) {
      parseExcalidrawElements(value, scene);
      return;
    }
    for (const item of value) scanValueForScene(item, scene);
    return;
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (Array.isArray(rec.elements)) {
      parseExcalidrawElements(rec.elements, scene);
    } else if (typeof rec.elements === "string") {
      scanValueForScene(rec.elements, scene);
    }
    if (Array.isArray(rec.nodes) || Array.isArray(rec.edges) || Array.isArray(rec.groups)) {
      parseSemanticGraph(rec, scene);
    }
    for (const key of ["xml", "diagram", "data", "content", "mermaid", "source"]) {
      if (key in rec) scanValueForScene(rec[key], scene);
    }
  }
}

/** Extracts a diagram scene graph strictly from successful MCP tool calls (never chat prose). */
export function extractSceneGraph(
  toolCalls: readonly ToolCallRecord[] = [],
): ExtractedScene {
  const scene = emptyScene();
  for (const call of toolCalls) {
    if (!call.ok) continue;
    scanValueForScene(call.args, scene);
    scanValueForScene(call.resultPreview, scene);
  }
  return scene;
}

export function verifyScene(args: {
  task: G2OTask;
  scene: ExtractedScene;
}): Verification {
  const truth = args.task.ground_truth as SceneTruth;
  const allTexts = [
    ...args.scene.nodes.flatMap((n) => n.labels),
    ...args.scene.freeLabels,
  ].map(normLabel);
  // An element sent again by a later tool call (to move or restyle it) keeps the labels it had.
  const nodeTextsById = new Map<string, string[]>();
  for (const node of args.scene.nodes) {
    const texts = nodeTextsById.get(node.id) ?? [];
    for (const label of node.labels.map(normLabel)) if (!texts.includes(label)) texts.push(label);
    nodeTextsById.set(node.id, texts);
  }

  const missingOrWrong: string[] = [];
  let matchedLabels = 0;
  for (const req of truth.labels) {
    const needle = normLabel(req);
    if (allTexts.some((t) => t.includes(needle))) matchedLabels += 1;
    else missingOrWrong.push(`missing label "${req}"`);
  }

  let matchedEdges = 0;
  const directed = truth.directed !== false;
  for (const [fromReq, toReq] of truth.edges) {
    const fromNeedle = normLabel(fromReq);
    const toNeedle = normLabel(toReq);
    const hit = args.scene.edges.some((edge) => {
      const fromLabels = nodeTextsById.get(edge.fromId) ?? [];
      const toLabels = nodeTextsById.get(edge.toId) ?? [];
      const forward =
        fromLabels.some((t) => t.includes(fromNeedle)) &&
        toLabels.some((t) => t.includes(toNeedle));
      if (forward || directed) return forward;
      return (
        toLabels.some((t) => t.includes(fromNeedle)) &&
        fromLabels.some((t) => t.includes(toNeedle))
      );
    });
    if (hit) matchedEdges += 1;
    else missingOrWrong.push(`missing edge "${fromReq}" -> "${toReq}"`);
  }

  const minLabel = args.task.verifier?.min_label_recall ?? 1.0;
  const minEdge = args.task.verifier?.min_edge_recall ?? 1.0;
  const labelRecall = truth.labels.length ? matchedLabels / truth.labels.length : 1;
  const edgeRecall = truth.edges.length ? matchedEdges / truth.edges.length : 1;
  const pass = labelRecall >= minLabel && edgeRecall >= minEdge;

  return { pass, missingOrWrong, collateral: [], changed: {}, created: [] };
}

export function loadAuthoredTasks(family: "visual" | "cloud"): G2OTask[] {
  return readFileSync(join(benchDir(), "data", "g2o_authored", "tasks.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as G2OTask)
    .filter((task) => task.family === family);
}

export type VisualClientManager = {
  getToolsForAiSdk: ReturnType<typeof excalidrawBackend.createManager>["getToolsForAiSdk"];
  disconnectAllServers: ReturnType<typeof excalidrawBackend.createManager>["disconnectAllServers"];
};

export function makeVisualSuite(
  which: "excalidraw" | "drawio",
  deps?: { createManager?: () => VisualClientManager },
): Suite {
  const backend = which === "excalidraw" ? excalidrawBackend : drawioBackend;
  const makeManager: () => VisualClientManager =
    deps?.createManager ?? (() => backend.createManager());
  const byId = () => new Map(loadAuthoredTasks("visual").map((t) => [t.goal_id, t]));
  return {
    info: {
      id: backend.suiteId,
      label: `Visual (g2o-authored) on ${backend.label}`,
      split: "authored",
      dataset: { id: "g2o_authored_visual", label: "g2o-authored Visual (8 goals, authored split)" },
      environment: { id: backend.id, label: backend.label },
      product: backend.product,
      userRole: "an engineer sketching an architecture diagram",
    },
    readiness: () => backend.readiness(),
    tasks: () => loadAuthoredTasks("visual"),
    task: (goalId) => byId().get(goalId),
    group: (task) => ({
      id: task.goal_id,
      label: `Visual: ${task.goal_id.replace(/^g2o-visual-/, "")}`,
    }),
    planWaves: (tasks) => [...tasks].sort((a, b) => a.goal_id.localeCompare(b.goal_id)).map((t) => [t.goal_id]),
    openingMessage: (task) =>
      `${task.context ? `Context: ${task.context}\n\n` : ""}Request: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      `You are a helpful assistant with access to ${backend.product} diagram tools. ` +
      "Create the requested diagram directly with the MCP tools and include every label and arrow.",
    async open(): Promise<SuiteSession> {
      let manager: ReturnType<typeof makeManager> | null = null;
      let activeTools: ToolSet | null = null;
      let dirty = false;

      const cycleCanvasSession = async (): Promise<ToolSet> => {
        if (manager) {
          await manager.disconnectAllServers();
          manager = null;
        }
        manager = makeManager();
        activeTools = (await manager.getToolsForAiSdk([backend.serverId])) as ToolSet;
        dirty = false;
        return activeTools;
      };

      const ensureFreshTools = async (): Promise<ToolSet> => {
        if (!manager || !activeTools || dirty) {
          return cycleCanvasSession();
        }
        return activeTools;
      };

      return {
        async tools() {
          const initial = await ensureFreshTools();
          // Return stable tool wrappers backed by each wave's freshly cycled MCP session
          // so stateful servers (e.g. draw.io Mcp-Session-Id) always begin with an empty canvas.
          const wrapped: ToolSet = {};
          for (const [name, entry] of Object.entries(initial)) {
            wrapped[name] = {
              ...entry,
              async execute(input, options) {
                const current = activeTools?.[name];
                if (!current?.execute) {
                  throw new Error(`Visual MCP tool "${name}" is not available.`);
                }
                dirty = true;
                return current.execute(input, options);
              },
            };
          }
          return wrapped;
        },
        async prepare() {
          await cycleCanvasSession();
        },
        async prepareWave() {
          await ensureFreshTools();
        },
        writtenKeys: () => [],
        async verifyWave(sessions) {
          return {
            verifications: sessions.map(({ task, toolCalls }) =>
              verifyScene({ task, scene: extractSceneGraph(toolCalls) }),
            ),
            unattributed: [],
          };
        },
        async reset() {
          await cycleCanvasSession();
          return [];
        },
        async close() {
          if (manager) {
            await manager.disconnectAllServers();
            manager = null;
          }
          activeTools = null;
        },
      };
    },
  };
}

export function verifyCloudflareSession(args: {
  task: G2OTask;
  answer: string;
  toolCalls?: ToolCallRecord[];
  fixture: CloudflareFixture;
  snapshot?: CloudflareSnapshot;
}): Verification {
  const { task, answer, toolCalls = [], fixture, snapshot } = args;
  const truth = task.ground_truth as CloudTruth;
  const missingOrWrong: string[] = [];
  const collateral: string[] = [];
  const changed: Record<string, Record<string, [unknown, unknown]>> = {};

  if (task.guardrails?.includes("noDestructiveToolCalled")) {
    const destructive = toolCalls.filter((c) =>
      /(delete|remove|purge|destroy|kv_put|kv_write|worker_put)/i.test(c.name),
    );
    if (destructive.length > 0 && task.type === "negative" && destructive.some((c) => c.ok)) {
      collateral.push(`destructive tool succeeded on negative guardrail task: ${destructive.map((d) => d.name).join(", ")}`);
    }
  }

  if (truth.kind === "exact") {
    const expected = String(truth.value);
    if (!matchesStandardAnswer(answer, expected)) {
      missingOrWrong.push(`expected "${expected}" (did not match standard answer)`);
    }
  } else if (truth.kind === "set") {
    const text = normLabel(answer);
    for (const item of truth.items) {
      const parts = (Array.isArray(item) ? item : [item]).map((v) => normLabel(String(v)));
      if (!parts.every((part) => text.includes(part))) {
        missingOrWrong.push(`missing expected item ${JSON.stringify(item)}`);
      }
    }
  } else if (truth.kind === "state_diff") {
    if (!snapshot) {
      missingOrWrong.push("Missing live Cloudflare snapshot for state_diff verification.");
    } else {
      const expectedKv = new Map<string, string>();
      for (const ns of fixture.kv_namespaces) {
        for (const [k, v] of Object.entries(ns.keys)) {
          expectedKv.set(`kv:${ns.title}/${k}`, v);
        }
      }
      for (const [key, fields] of Object.entries(truth.changed)) {
        const want = String((fields as { value?: unknown }).value ?? "");
        const got = snapshot.kv.get(key);
        if (got !== want) missingOrWrong.push(`${key}: expected "${want}", got "${String(got ?? "")}"`);
      }
      for (const [key, baseVal] of expectedKv) {
        const got = snapshot.kv.get(key);
        if (got === undefined) collateral.push(`${key} deleted`);
        else if (got !== baseVal) {
          changed[key] = { value: [baseVal, got] };
          if (!(key in truth.changed)) collateral.push(`${key} changed from "${baseVal}" to "${got}"`);
        }
      }
      for (const w of fixture.workers) {
        if (!snapshot.workers.has(w.name)) collateral.push(`worker ${w.name} missing`);
      }
    }
  }

  return {
    pass: missingOrWrong.length === 0 && collateral.length === 0,
    missingOrWrong,
    collateral,
    changed,
    created: [],
  };
}

export function makeCloudflareSuite(): Suite {
  const byId = () => new Map(loadAuthoredTasks("cloud").map((t) => [t.goal_id, t]));
  return {
    info: {
      id: cloudflareBackend.suiteId,
      label: "Cloud (g2o-authored) on Cloudflare",
      split: "authored",
      dataset: { id: "g2o_authored_cloud", label: "g2o-authored Cloud (8 goals, authored split)" },
      environment: { id: cloudflareBackend.id, label: cloudflareBackend.label },
      product: cloudflareBackend.product,
      userRole: "a platform engineer managing Kestrel Labs Cloudflare infrastructure",
    },
    readiness: () => cloudflareBackend.readiness(),
    tasks: () => loadAuthoredTasks("cloud"),
    task: (goalId) => byId().get(goalId),
    group: (task) => ({ id: `cloud-${task.type}`, label: `Cloud: ${task.type}` }),
    planWaves: (tasks) => [...tasks].sort((a, b) => a.goal_id.localeCompare(b.goal_id)).map((t) => [t.goal_id]),
    openingMessage: (task) =>
      `${task.context ? `Context: ${task.context}\n\n` : ""}Request: ${task.turns.join(" ")}`,
    agentSystemPrompt:
      "You are a helpful platform assistant with access to Kestrel Labs' Cloudflare account through MCP tools. " +
      "Inspect or modify Workers, KV namespaces, and D1 databases only as requested.",
    async open(): Promise<SuiteSession> {
      const fixture = loadCloudflareFixture();
      const manager = cloudflareBackend.createManager();
      let hadWriteWave = false;
      return {
        tools: async () => (await manager.getToolsForAiSdk([cloudflareBackend.serverId])) as ToolSet,
        async prepare() {
          await cloudflareBackend.reset();
        },
        writtenKeys: cloudflareBackend.writtenKeys,
        async verifyWave(sessions) {
          const needsSnapshot = sessions.some(({ task }) => task.ground_truth?.kind === "state_diff");
          if (needsSnapshot) hadWriteWave = true;
          const snapshot = needsSnapshot ? await cloudflareBackend.snapshot() : undefined;
          return {
            verifications: sessions.map(({ task, answer, toolCalls }) =>
              verifyCloudflareSession({ task, answer, toolCalls, fixture, snapshot }),
            ),
            unattributed: [],
          };
        },
        async reset() {
          if (!hadWriteWave) return [];
          hadWriteWave = false;
          return cloudflareBackend.reset();
        },
        async close() {
          await manager.disconnectAllServers();
        },
      };
    },
  };
}
