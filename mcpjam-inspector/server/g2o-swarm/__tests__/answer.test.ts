import { describe, expect, it } from "vitest";
import {
  gradeAnswer,
  LITERATURE,
  loadAnswerTasks,
  normalize,
  PUBMEDQA,
  statedDecision,
  WEB_SEARCH,
} from "../datasets/answer.js";
import { planAnswerWaves } from "../datasets/answer-suite.js";
import type { G2OTask } from "../types.js";

const task = (ground_truth: G2OTask["ground_truth"], turns = ["Question?"]): G2OTask => ({
  goal_id: "t",
  source: { benchmark: "test" },
  type: "read",
  turns,
  ground_truth,
});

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

  it("passes when every gold title is in the reply, ignoring case and punctuation", () => {
    const v = gradeAnswer(task(truth), "1. *attention is all you need*\n2. BERT — pre-training");
    expect(v.pass).toBe(true);
  });

  it.each(["1. ", "- ", ""])(
    "counts only the top five titles with prefix %s",
    (prefix) => {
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
      expect(gradeAnswer(task(truth), reply).pass).toBe(false);
    },
  );

  it("uses both list position and rank for the cutoff", () => {
    const input = task({ kind: "set", items: [truth.items[0]] });
    const answer = "1. A\n2. B\n3. C\n4. D\n6. E\n5. Attention Is All You Need";
    expect(gradeAnswer(input, answer).pass).toBe(false);
  });

  it("uses the dataset cutoff and keeps markdown titles intact", () => {
    const input = { ...task(truth), verifier: { kind: "set_recall", k: 2 } };
    const answer =
      "Here are my picks:\n1. [Attention Is All You Need](https://example.org)\n2. **BERT: Pre-training**";
    expect(gradeAnswer(input, answer).pass).toBe(true);
    expect(
      gradeAnswer(
        { ...input, verifier: { kind: "set_recall", k: 1 } },
        answer,
      ).pass,
    ).toBe(false);
  });

  it("distinguishes a longer paper title from a trailing identifier", () => {
    const one = task({ kind: "set", items: [truth.items[0]] });
    const answer = "1. Attention Is All You Need";
    expect(gradeAnswer(one, answer + " Revisited").pass).toBe(false);
    expect(gradeAnswer(one, answer + " — arXiv:1706.03762").pass).toBe(true);
  });

  it("extracts bold or quoted titles when followed by inline commentary", () => {
    const one = task({ kind: "set", items: [truth.items[0]] });
    const bert = task({
      kind: "set",
      items: [
        {
          title: "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
          title_norm: normalize(
            "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
          ),
        },
      ],
    });
    expect(
      gradeAnswer(
        one,
        "I searched arXiv and found these papers:\n1. **Attention Is All You Need** — Introduces the Transformer architecture (Vaswani et al., 2017)",
      ).pass,
    ).toBe(true);
    expect(
      gradeAnswer(
        one,
        "1. **[Attention Is All You Need](https://arxiv.org/abs/1706.03762)** — Vaswani et al.",
      ).pass,
    ).toBe(true);
    expect(
      gradeAnswer(
        one,
        "1. **Attention Is All You Need** (Vaswani et al., 2017)",
      ).pass,
    ).toBe(true);
    expect(
      gradeAnswer(
        one,
        '1. "Attention Is All You Need" — Introduces self-attention.',
      ).pass,
    ).toBe(true);
    expect(
      gradeAnswer(
        bert,
        "1. **BERT**: Pre-training of Deep Bidirectional Transformers for Language Understanding",
      ).pass,
    ).toBe(true);
    expect(
      gradeAnswer(
        one,
        "1. **Attention Is All You Need** Revisited",
      ).pass,
    ).toBe(false);
    expect(
      gradeAnswer(
        one,
        "1. **Attention Is All You Need Revisited** — follow-up paper",
      ).pass,
    ).toBe(false);
  });

  it("names each missing paper", () => {
    const v = gradeAnswer(task(truth), "Attention Is All You Need");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong).toEqual(['paper not returned: "BERT: Pre-training"']);
  });
});

describe("PubMedQA", () => {
  const truth = { kind: "exact" as const, fields: { pmid: "8165771", final_decision: "yes" } };

  it("grades stated decisions deterministically without calling an LLM", () => {
    const v = gradeAnswer(task(truth), "PMID 8165771. **Answer: Yes.**");
    expect(v.pass).toBe(true);
  });

  it("fails a reply that cites another study", () => {
    const v = gradeAnswer(task(truth), "PMID 81657712. Answer: yes");
    expect(v.missingOrWrong).toEqual(["PMID 8165771 not cited"]);
  });

  it("fails deterministically when no clear decision is stated", () => {
    const v = gradeAnswer(task(truth), "PMID 8165771 suggests further research is needed.");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong[0]).toContain("did not state a clear decision");
  });

  it("fails deterministically on conflicting or wrong decisions", () => {
    const wrong = gradeAnswer(task(truth), "PMID 8165771. Decision: maybe");
    expect(wrong.pass).toBe(false);
    expect(wrong.missingOrWrong[0]).toContain('reply said "maybe"');
  });

  it("finds the last stated decision", () => {
    expect(statedDecision("The answer: no")).toBe("no");
    expect(statedDecision("It is unclear.")).toBeNull();
  });
});

describe("SimpleQA and FRAMES", () => {
  const truth = { kind: "exact" as const, answer: "Ada Lovelace" };

  it("passes an exact or unambiguous standard mention deterministically", () => {
    expect(gradeAnswer(task(truth), "It was ada lovelace.").pass).toBe(true);
    expect(gradeAnswer(task(truth), "Based on records, **Final answer:** Ada Lovelace.").pass).toBe(
      true,
    );
  });

  it.each(["Not 9. The correct answer is 10.", "9 or 10", "-9", "9.5"])(
    "does not accept an incidental match in %s",
    (answer) => {
      expect(gradeAnswer(task({ kind: "exact", answer: "9" }), answer).pass).toBe(false);
    },
  );

  it("fails deterministically when the standard answer is absent", () => {
    const v = gradeAnswer(task(truth), "I could not find it.");
    expect(v.pass).toBe(false);
    expect(v.missingOrWrong).toEqual(['expected "Ada Lovelace" (did not match standard answer)']);
  });

  it("fails an empty reply", () => {
    expect(gradeAnswer(task(truth), "  ").missingOrWrong).toEqual(["no answer"]);
  });
});
