import { describe, expect, it } from "vitest";
import { heldOutAgreement, TextClassifier } from "../flow/classifier.js";
import { matchCategory } from "../flow/label.js";
import { buildFlowSankey, isDiscordant, runFlowAnalysis } from "../flow/pipeline.js";
import { generateTaxonomy, parseCategories, shuffled } from "../flow/taxonomy.js";
import type { AskJson, FlowAxis, FlowTaxonomy, SessionFlowLabels } from "../flow/types.js";
import type { RunRecord, SessionRecord } from "../types.js";

function session(id: string, persona: string, pass: boolean, userReply: string): SessionRecord {
  return {
    id,
    goalId: id,
    templateId: "frames",
    wave: 1,
    trial: 1,
    persona: { id: persona, name: `${persona} PM`, style: persona === "friendly" ? "warm, thanks people" : "terse" },
    status: "done",
    messages: [
      { role: "user", text: `Question ${id}`, at: 1 },
      { role: "assistant", text: "The answer is 2.", at: 2 },
      { role: "user", text: userReply, at: 3 },
    ],
    toolCalls: [{ name: "web_search", args: { q: id }, ok: true, ms: 5, resultPreview: "", wroteKeys: [] }],
    usage: { inputTokens: 1, outputTokens: 1 },
    latencyMs: 10,
    verification: { pass, missingOrWrong: pass ? [] : ["wrong answer"], collateral: [], changed: {}, created: [] },
  };
}

function run(sessions: SessionRecord[]): RunRecord {
  return {
    id: "g2o_test",
    createdAt: 1,
    updatedAt: 1,
    status: "done",
    phase: "done",
    config: {
      suite: "web-search-exa",
      goalIds: sessions.map((s) => s.id),
      trials: 1,
      maxPersonaTurns: 3,
      maxAgentSteps: 5,
      agentModel: "a",
      personaModel: "a",
      judgeModel: "a",
    },
    waves: [],
    sessions,
    unattributed: [],
    leftovers: [],
  };
}

const TAXONOMY: Record<FlowAxis, Array<{ name: string; description: string; tone?: string }>> = {
  goal: [{ name: "Multi Hop Lookup", description: "Questions chaining facts." }],
  behavior: [
    { name: "Single Search", description: "One search then answer." },
    { name: "Repeated Search", description: "Several searches." },
  ],
  outcome: [
    { name: "Correct Answer", description: "Matches ground truth." },
    { name: "Confident Wrong Answer", description: "Wrong but stated firmly." },
  ],
  sentiment: [
    { name: "Explicit Approval", description: "User says the answer works.", tone: "positive" },
    { name: "Courtesy Only", description: "Thanks without judging.", tone: "neutral" },
    { name: "Annoyed Correction", description: "User pushes back.", tone: "negative" },
  ],
};

/** A scripted model: answers each prompt kind from the session text it contains. */
const stub: AskJson = async ({ system, prompt }) => {
  const usage = { inputTokens: 10, outputTokens: 5 };
  if (system.startsWith("You summarize one recorded session")) {
    const failed = prompt.includes("FAILED");
    return {
      value: {
        goal: "answer a multi-hop trivia question",
        behavior: "ran one web search then answered",
        outcome: failed ? "a confident but wrong final answer" : "a correct final answer",
      },
      ...usage,
    };
  }
  if (system.startsWith("You read one recorded chat")) {
    const reply = prompt.split("USER: ").pop() ?? "";
    if (reply.includes("works")) return { value: { sentiment: "accepts it", quote: "That works.", basis: "explicit", tone: "positive" }, ...usage };
    if (reply.includes("Thanks")) return { value: { sentiment: "thanks politely", quote: "Thanks!", basis: "politeness_only", tone: "neutral" }, ...usage };
    return { value: { sentiment: "pushes back", quote: "No, wrong.", basis: "explicit", tone: "negative" }, ...usage };
  }
  if (system.includes("build a taxonomy of")) {
    const axis = (system.match(/taxonomy of (\w+)/)?.[1] ?? "goal") as FlowAxis;
    return { value: { categories: TAXONOMY[axis] }, ...usage };
  }
  if (system.startsWith("Assign each")) {
    const lines = prompt.split("\n");
    const labels = lines.map((line, i) => {
      let category = "Multi Hop Lookup";
      if (system.startsWith("Assign each behavior")) category = "Single Search";
      if (system.startsWith("Assign each outcome")) category = line.includes("wrong") ? "Confident Wrong Answer" : "Correct Answer";
      if (system.startsWith("Assign each sentiment")) {
        category = line.includes("accepts") ? "explicit approval" : line.includes("thanks") ? "Courtesy Only" : "Annoyed Correction";
      }
      return { i: i + 1, category };
    });
    return { value: { labels }, ...usage };
  }
  if (system.startsWith("You name how one simulated-user persona")) {
    return { value: { mood: "Relieved", tone: "positive", reason: "Accepted the answers." }, ...usage };
  }
  throw new Error(`unexpected prompt: ${system.slice(0, 40)}`);
};

describe("TNT-LLM session flow", () => {
  it("summarizes, builds taxonomies, labels, and flags satisfied-but-failed sessions", async () => {
    const sessions = [
      session("s1", "terse", false, "2. That works."),
      session("s2", "terse", true, "2. That works."),
      session("s3", "friendly", false, "Thanks!"),
      session("s4", "friendly", true, "No, wrong."),
    ];
    const phases: string[] = [];
    const report = await runFlowAnalysis(run(sessions), stub, { model: "m", product: "Exa", batchSize: 2 }, (p) => phases.push(p));
    expect(phases).toContain("Summarizing sessions");
    expect(report.taxonomies.sentiment.categories.map((c) => c.tone)).toEqual(["positive", "neutral", "negative"]);
    expect(report.taxonomies.goal.history.map((h) => h.step)).toEqual(["generate", "update", "review"]);
    const byId = Object.fromEntries(report.labels.map((l) => [l.sessionId, l]));
    expect(byId.s1.labels.outcome.categoryId).toBe("confident_wrong_answer");
    expect(byId.s1.labels.sentiment).toEqual({ categoryId: "explicit_approval", source: "llm" });
    // Positive on a failed end state, and negative on a passed one, disagree.
    expect(byId.s1.discordant).toBe(true);
    expect(byId.s4.discordant).toBe(true);
    // Courtesy alone is neutral, so it never counts as satisfied-but-failed.
    expect(byId.s3.discordant).toBe(false);
    expect(report.metrics).toMatchObject({ sessions: 4, verified: 4, passed: 2, positiveOnFailed: 1, politenessOnlyOnFailed: 1 });
    const link = report.sankey.links.find((l) => l.source === "outcome:confident_wrong_answer" && l.target === "sentiment:explicit_approval");
    expect(link).toMatchObject({ count: 1, discordantCount: 1 });
    expect(report.sankey.links.filter((l) => !l.source.startsWith("outcome:")).every((l) => l.discordantCount === 0)).toBe(true);
    const terse = report.personas.find((p) => p.personaId === "terse");
    expect(terse).toMatchObject({ mood: "Relieved", sessions: 2, verified: 2, passed: 1, discordant: 1 });
    expect(report.usage.calls).toBeGreaterThan(8);
  });

  it("labels sessions past the model's sample with the trained classifier", async () => {
    const sessions = Array.from({ length: 6 }, (_, i) =>
      session(`s${i}`, "terse", i % 2 === 0, i % 2 === 0 ? "That works." : "No, wrong."),
    );
    const report = await runFlowAnalysis(run(sessions), stub, { model: "m", product: "Exa", llmLabelLimit: 4 });
    expect(report.method).toMatchObject({ llmLabeled: 4, classifierLabeled: 2 });
    const late = report.labels.filter((l) => l.sessionId === "s4" || l.sessionId === "s5");
    expect(late.map((l) => l.labels.sentiment.source)).toEqual(["classifier", "classifier"]);
    expect(late.map((l) => l.labels.sentiment.categoryId)).toEqual(["explicit_approval", "annoyed_correction"]);
  });

  it("keeps a session when its summary call fails", async () => {
    const failing: AskJson = async (args) => {
      if (args.system.startsWith("You read one recorded chat")) throw new Error("rate limited");
      return stub(args);
    };
    const report = await runFlowAnalysis(run([session("s1", "terse", true, "ok")]), failing, { model: "m", product: "Exa" });
    expect(report.summaries[0].error).toContain("rate limited");
    expect(report.summaries[0].basis).toBe("insufficient");
    expect(report.labels).toHaveLength(1);
  });

  it("reports a failed label batch and labels its sessions with the classifier", async () => {
    let sentimentBatches = 0;
    const flaky: AskJson = async (args) => {
      if (args.system.startsWith("Assign each sentiment") && sentimentBatches++ === 1) throw new Error("timeout");
      return stub(args);
    };
    const sessions = Array.from({ length: 12 }, (_, i) =>
      session(`s${i}`, "terse", true, i % 2 === 0 ? "That works." : "No, wrong."),
    );
    const report = await runFlowAnalysis(run(sessions), flaky, { model: "m", product: "Exa" });
    expect(report.method.labelErrors).toEqual(["sentiment: timeout"]);
    const late = report.labels.slice(10);
    expect(late.map((l) => l.labels.sentiment)).toEqual([
      { categoryId: "explicit_approval", source: "classifier" },
      { categoryId: "annoyed_correction", source: "classifier" },
    ]);
  });

  it("rejects a run with nothing to analyze", async () => {
    await expect(runFlowAnalysis(run([]), stub, { model: "m", product: "Exa" })).rejects.toThrow("no finished sessions");
  });
});

describe("taxonomy helpers", () => {
  it("parses categories, dedupes ids, caps the count, and defaults tone", () => {
    const parsed = parseCategories(
      "sentiment",
      { categories: [{ name: "Calm", description: "d" }, { name: "calm", description: "e", tone: "negative" }, { name: "" }, { name: "Third" }] },
      2,
    );
    expect(parsed).toEqual([
      { id: "calm", name: "Calm", description: "d", tone: "neutral" },
      { id: "calm_2", name: "calm", description: "e", tone: "negative" },
    ]);
  });

  it("shuffles deterministically", () => {
    expect(shuffled([1, 2, 3, 4, 5], 3)).toEqual(shuffled([1, 2, 3, 4, 5], 3));
    expect(shuffled([1, 2, 3, 4, 5], 3).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("keeps the previous taxonomy when an update returns nothing", async () => {
    let calls = 0;
    const ask: AskJson = async () => {
      calls += 1;
      return { value: calls === 1 ? { categories: [{ name: "A", description: "a" }] } : {}, inputTokens: 0, outputTokens: 0 };
    };
    const taxonomy = await generateTaxonomy(ask, "goal", ["x", "y", "z"], { batchSize: 1, maxCategories: 5 });
    expect(taxonomy.categories.map((c) => c.name)).toEqual(["A"]);
    expect(taxonomy.history.map((h) => h.step)).toEqual(["generate", "update", "update", "review"]);
  });

  it("matches a label to a category by name, case, or containment", () => {
    const cats = [{ id: "explicit_approval", name: "Explicit Approval", description: "" }];
    expect(matchCategory("explicit approval", cats)).toBe("explicit_approval");
    expect(matchCategory("Explicit Approval (positive)", cats)).toBe("explicit_approval");
    expect(matchCategory("Something else", cats)).toBeNull();
  });
});

describe("classifier and discordance", () => {
  it("learns word patterns and reports held-out agreement", () => {
    const texts = Array.from({ length: 20 }, (_, i) => (i % 2 ? "user thanks warmly approves" : "user annoyed pushes back"));
    const labels = texts.map((t) => (t.includes("thanks") ? "pos" : "neg"));
    expect(new TextClassifier().fit(texts, labels).predict("annoyed again")).toBe("neg");
    expect(heldOutAgreement(texts, labels)).toBe(1);
    expect(heldOutAgreement(texts.slice(0, 5), labels.slice(0, 5))).toBeNull();
  });

  it("marks only positive-on-failed and negative-on-passed", () => {
    expect(isDiscordant("positive", false)).toBe(true);
    expect(isDiscordant("negative", true)).toBe(true);
    expect(isDiscordant("neutral", false)).toBe(false);
    expect(isDiscordant("positive", null)).toBe(false);
  });

  it("names unlabeled sessions and keeps them inert in the Sankey", () => {
    const empty = (axis: FlowAxis): FlowTaxonomy => ({ axis, categories: [], history: [] });
    const row: SessionFlowLabels = {
      sessionId: "s",
      personaId: "p",
      labels: {
        goal: { categoryId: "__unlabeled__", source: "fallback" },
        behavior: { categoryId: "__unlabeled__", source: "fallback" },
        outcome: { categoryId: "__unlabeled__", source: "fallback" },
        sentiment: { categoryId: "__unlabeled__", source: "fallback" },
      },
      verified: true,
      partial: false,
      discordant: false,
    };
    const sankey = buildFlowSankey(
      { goal: empty("goal"), behavior: empty("behavior"), outcome: empty("outcome"), sentiment: empty("sentiment") },
      [row],
    );
    expect(sankey.nodes.every((n) => n.label === "Not analyzed" && !n.clickable && n.passed === 1)).toBe(true);
  });
});
