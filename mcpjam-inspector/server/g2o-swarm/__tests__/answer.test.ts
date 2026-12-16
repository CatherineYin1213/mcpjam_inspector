import { beforeEach, describe, expect, it, vi } from "vitest";

const askJson = vi.fn();
vi.mock("../llm.js", () => ({ askJson: (...args: unknown[]) => askJson(...args) }));

const { gradeAnswer, LITERATURE, loadAnswerTasks, normalize, PUBMEDQA, statedDecision, WEB_SEARCH } =
  await import("../datasets/answer.js");
const { planAnswerWaves } = await import("../datasets/answer-suite.js");
type G2OTask = import("../types.js").G2OTask;

const task = (ground_truth: G2OTask["ground_truth"], turns = ["Question?"]): G2OTask => ({
  goal_id: "t",
  source: { benchmark: "test" },
  type: "read",
  turns,
  ground_truth,
});

beforeEach(() => askJson.mockReset());

describe("loading", () => {
  it("loads the read-only datasets with the expected task counts", () => {
    expect(loadAnswerTasks(LITERATURE)).toHaveLength(60);
    expect(loadAnswerTasks(PUBMEDQA)).toHaveLength(50);
    expect(loadAnswerTasks(WEB_SEARCH)).toHaveLength(100);
  });

  it("puts every task in a group and every wave under the size cap", () => {
    const tasks = loadAnswerTasks(WEB_SEARCH);
    expect(tasks.every((t) => WEB_SEARCH.group(t).id)).toBe(true);
    const waves = planAnswerWaves(tasks);
    expect(waves.flat()).toHaveLength(100);
    expect(Math.max(...waves.map((w) => w.length))).toBe(5);
  });
});

describe("LitSearch", () => {
  const truth = {
    kind: "set" as const,
    items: [
      { title: "Attention Is All You Need", title_norm: normalize("Attention Is All You Need") },
      { title: "BERT: Pre-training", title_norm: normalize("BERT: Pre-training") },
    ],
  };

  it("passes when every gold title is in the reply, ignoring case and punctuation", async () => {
    const v = await gradeAnswer(task(truth), "1. *attention is all you need*\n2. BERT — pre-training", "m");
    expect(v.pass).toBe(true);
  });

  it.each(["1. ", "- ", ""])(
    "counts only the top five titles with prefix %s",
    async (prefix) => {
      const items = [
        "Attention Is All You Need",
        "A",
        "B",
        "C",
        "D",
        "BERT: Pre-training",
      ];
      const reply = items
        .map((s, i) => (prefix === "1. " ? String(i + 1) + ". " : prefix) + s)
        .join("\n");
      expect((await gradeAnswer(task(truth), reply, "m")).pass).toBe(false);
    },
  );

  it("uses both list position and rank for the cutoff", async () => {
    const input = task({ kind: "set", items: [truth.items[0]] });
    const answer = "1. A\n2. B\n3. C\n4. D\n6. E\n5. Attention Is All You Need";
    expect((await gradeAnswer(input, answer, "m")).pass).toBe(false);
  });

  it("uses the dataset cutoff and keeps markdown titles intact", async () => {
    const input = { ...task(truth), verifier: { kind: "set_recall", k: 2 } };
    const answer =
      "Here are my picks:\n1. [Attention Is All You Need](https://example.org)\n2. **BERT: Pre-training**";
    expect((await gradeAnswer(input, answer, "m")).pass).toBe(true);
    expect(
      (
        await gradeAnswer(
          { ...input, verifier: { kind: "set_recall", k: 1 } },
          answer,
          "m",
        )
      ).pass,
    ).toBe(false);
  });

  it("distinguishes a longer paper title from a trailing identifier", async () => {
    const one = task({ kind: "set", items: [truth.items[0]] });
    const answer = "1. Attention Is All You Need";
    expect((await gradeAnswer(one, answer + " Revisited", "m")).pass).toBe(
      false,
    );
    expect(
      (await gradeAnswer(one, answer + " — arXiv:1706.03762", "m")).pass,
    ).toBe(true);
  });

  it("names each missing paper", async () => {
    const v = await gradeAnswer(task(truth), "Attention Is All You Need", "m");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong).toEqual(['paper not returned: "BERT: Pre-training"']);
  });
});

describe("PubMedQA", () => {
  const truth = { kind: "exact" as const, fields: { pmid: "8165771", final_decision: "yes" } };

  it("reads a stated decision without calling the model", async () => {
    const v = await gradeAnswer(task(truth), "PMID 8165771. **Answer: Yes.**", "m");
    expect(v.pass).toBe(true);
    expect(askJson).not.toHaveBeenCalled();
  });

  it("fails a reply that cites another study", async () => {
    const v = await gradeAnswer(task(truth), "PMID 81657712. Answer: yes", "m");
    expect(v.missingOrWrong).toEqual(["PMID 8165771 not cited"]);
  });

  it("asks the model when the reply does not state a decision plainly", async () => {
    askJson.mockResolvedValue({ value: { decision: "maybe" } });
    const v = await gradeAnswer(task(truth), "PMID 8165771 suggests it may help in some cases.", "m");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong[0]).toContain('reply said "maybe"');
  });

  it("finds the last stated decision", () => {
    expect(statedDecision("The answer: no")).toBe("no");
    expect(statedDecision("It is unclear.")).toBeNull();
  });
});

describe("SimpleQA and FRAMES", () => {
  const truth = { kind: "exact" as const, answer: "Ada Lovelace" };

  it("passes an exact mention without calling the model", async () => {
    expect((await gradeAnswer(task(truth), "It was ada lovelace.", "m")).pass).toBe(true);
    expect(askJson).not.toHaveBeenCalled();
  });

  it.each(["Not 9. The correct answer is 10.", "9 or 10", "-9", "9.5"])(
    "does not accept an incidental match in %s",
    async (answer) => {
      askJson.mockResolvedValue({ value: { grade: "INCORRECT" } });
      expect(
        (await gradeAnswer(task({ kind: "exact", answer: "9" }), answer, "m"))
          .pass,
      ).toBe(false);
      expect(askJson).toHaveBeenCalledOnce();
    },
  );

  it("uses the model grade otherwise", async () => {
    askJson.mockResolvedValue({ value: { grade: "NOT_ATTEMPTED" } });
    const v = await gradeAnswer(task(truth), "I could not find it.", "m");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong).toEqual(['expected "Ada Lovelace" (not answered)']);
  });

  it("fails an empty reply", async () => {
    expect((await gradeAnswer(task(truth), "  ", "m")).missingOrWrong).toEqual(["no answer"]);
  });
});
