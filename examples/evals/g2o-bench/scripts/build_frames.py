"""FRAMES (Apache-2.0) -> G2O multi-hop web-search tasks for Tavily and Exa.

    python3 build_frames.py --frames <frames test CSV>

Krishna et al., Fact, Fetch, and Reason: A Unified Evaluation of
Retrieval-Augmented Generation (FRAMES), NAACL 2025, arXiv:2409.12941;
google/frames-benchmark (Apache-2.0). 824 multi-hop questions over Wikipedia,
each with one answer.

Input: the test CSV with the prompt and answer columns (`Prompt`/`Answer` as on
the Hub, or `question`/`true_answer`).

Subset rule: drop questions with time-sensitive wording (as of, current(ly),
today, now, latest, still, recent(ly), this year, present, so far, to date,
nowadays), then take the first 40 by sha256("g2o-v1:frames-<row>").
Question text and answer are unchanged. Grading: FRAMES-style auto-rater
(LLM checks the final answer against the gold answer), after a normalised exact
match short-cut.
"""
import argparse, csv, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _subset import pick, write_jsonl  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "frames")
N = 40
SERVERS = ["tavily", "exa"]
TIME_WORDS = re.compile(r"\b(as of|current(ly)?|today|now|latest|still|recent(ly)?|this year|present|so far|to date|nowadays)\b", re.I)
CONTEXT = "Use web search to answer. End with a short final answer."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", required=True)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    rows = list(csv.DictReader(open(a.frames, newline="", encoding="utf-8")))
    for i, r in enumerate(rows):
        r["row"] = i
        r["q"] = r.get("Prompt") or r.get("question")
        r["a"] = r.get("Answer") or r.get("true_answer")
        r["links"] = [r[k] for k in sorted(r) if k.startswith("wikipedia_link") and r[k]]
    stable = [r for r in rows if not TIME_WORDS.search(r["q"])]
    chosen = sorted(pick(stable, key=lambda r: f"frames-{r['row']}", n=N), key=lambda r: r["row"])
    out = []
    for r in chosen:
        out.append({
            "goal_id": f"frames-{r['row']:03d}",
            "source": {"benchmark": "FRAMES", "license": "Apache-2.0", "split": "test", "row": r["row"],
                       "reference_urls": r["links"]},
            "family": "web_search",
            "servers": SERVERS,
            "type": "read",
            "mutates": False,
            "difficulty": "L3",
            "turns": [r["q"]],
            "context": CONTEXT,
            "initial_state": "none (live web)",
            "reset": "none (read-only)",
            "ground_truth": {"kind": "exact", "answer": r["a"]},
            "verifier": {"kind": "llm_answer_match", "pass": "TRUE",
                         "note": "normalised exact match first; otherwise the FRAMES auto-rater prompt (does the answer contain the gold answer's meaning)"},
            "expected_outcome": f"Final answer: {r['a']}",
        })
    write_jsonl(os.path.join(OUT, "tasks.jsonl"), out)
    lines = [f"{len(out)} goals x {len(SERVERS)} servers ({', '.join(SERVERS)}) = {len(out) * len(SERVERS)} tasks",
             f"input: {len(rows)} questions; without time-sensitive wording: {len(stable)}"]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
