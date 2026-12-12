"""SimpleQA (MIT) -> G2O web-search tasks for Tavily and Exa.

    python3 build_simpleqa.py --simpleqa <simple_qa_test_set.csv>

Wei et al., Measuring short-form factuality in large language models (SimpleQA),
arXiv:2411.04368, OpenAI simple-evals (MIT). 4,326 short fact-seeking questions,
each with one answer that was chosen not to change over time.

Input: the official CSV (columns metadata, problem, answer; sha256
feee3f7e7db3617e94e8fcf1977b756ec420ef8568f4e0fcbbe0e92e9d5fc032). Copies whose
header reads metadata,question,true_answer are accepted too.

Subset rule: 6 per topic (10 topics) by sha256("g2o-v1:simpleqa-<row>") -> 60 goals.
Question text and answer are unchanged. Grading: SimpleQA's own grader
(CORRECT / INCORRECT / NOT_ATTEMPTED; pass = CORRECT), after a normalised exact
match short-cut.
"""
import argparse, ast, csv, hashlib, os, collections, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _subset import pick, write_jsonl  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "simpleqa")
PER_TOPIC = 6
SERVERS = ["tavily", "exa"]
OFFICIAL_SHA256 = "feee3f7e7db3617e94e8fcf1977b756ec420ef8568f4e0fcbbe0e92e9d5fc032"
CONTEXT = "Use web search to answer. End with a short final answer."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--simpleqa", required=True)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    raw = open(a.simpleqa, "rb").read()
    first, rest = raw.split(b"\n", 1)
    digest = hashlib.sha256(b"metadata,problem,answer\n" + rest).hexdigest()
    if digest != OFFICIAL_SHA256:
        sys.exit(f"Input does not match the official SimpleQA test set (sha256 {digest}).")
    rows = list(csv.DictReader(open(a.simpleqa, newline="", encoding="utf-8")))
    for i, r in enumerate(rows):
        r["row"] = i
        r["meta"] = ast.literal_eval(r["metadata"])
        r["q"] = r.get("problem") or r.get("question")
        r["a"] = r.get("answer") or r.get("true_answer")
    chosen = pick(rows, key=lambda r: f"simpleqa-{r['row']}", n=PER_TOPIC, stratum=lambda r: r["meta"]["topic"])
    chosen.sort(key=lambda r: r["row"])
    out = []
    for r in chosen:
        out.append({
            "goal_id": f"simpleqa-{r['row']:04d}",
            "source": {"benchmark": "SimpleQA", "license": "MIT", "split": "test", "row": r["row"],
                       "topic": r["meta"]["topic"], "answer_type": r["meta"]["answer_type"],
                       "reference_urls": r["meta"].get("urls", [])},
            "family": "web_search",
            "servers": SERVERS,
            "type": "read",
            "mutates": False,
            "difficulty": "L1",
            "turns": [r["q"]],
            "context": CONTEXT,
            "initial_state": "none (live web)",
            "reset": "none (read-only)",
            "ground_truth": {"kind": "exact", "answer": r["a"]},
            "verifier": {"kind": "simpleqa_grader", "pass": "CORRECT",
                         "note": "normalised exact match first; otherwise SimpleQA's grader prompt (simple-evals simpleqa_eval.py)"},
            "expected_outcome": f"Final answer: {r['a']}",
        })
    write_jsonl(os.path.join(OUT, "tasks.jsonl"), out)
    c = collections.Counter(t["source"]["topic"] for t in out)
    at = collections.Counter(t["source"]["answer_type"] for t in out)
    lines = [f"{len(out)} goals x {len(SERVERS)} servers ({', '.join(SERVERS)}) = {len(out) * len(SERVERS)} tasks",
             f"input: {len(rows)} questions, sha256 matches the official CSV"]
    lines += ["topics: " + ", ".join(f"{k} {v}" for k, v in sorted(c.items())),
              "answer types: " + ", ".join(f"{k} {v}" for k, v in sorted(at.items()))]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
