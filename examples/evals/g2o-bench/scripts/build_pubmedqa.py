"""PubMedQA (MIT) -> G2O literature tasks for PubMed.

    python3 build_pubmedqa.py --pubmedqa <clone of https://github.com/pubmedqa/pubmedqa>

Jin et al., PubMedQA: A Dataset for Biomedical Research Question Answering,
EMNLP 2019, arXiv:1909.06146. PQA-L has 1,000 expert-labelled questions, each the
title question of one PubMed article, with a yes / no / maybe answer.

We use the official 500-question test split (data/test_ground_truth.json) in the
open-book retrieval setting: the agent gets only the question and must find the
source article on PubMed. The question text and its label are unchanged; the
setting (retrieve instead of being handed the abstract) is ours, so the split is
labelled `test-retrieval`.

Subset rule: first 50 test PMIDs by sha256("g2o-v1:pubmedqa-<pmid>").
Pass = the cited PMID is the source article AND the answer matches the label.
"""
import argparse, json, os, collections, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _subset import pick, write_jsonl  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "pubmedqa")
N = 50
SERVERS = ["pubmed"]
CONTEXT = ("Answer from the PubMed study that addresses this question. Reply with the "
           "study's PMID and its answer: yes, no, or maybe.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pubmedqa", required=True)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    data = json.load(open(os.path.join(a.pubmedqa, "data", "ori_pqal.json")))
    test = json.load(open(os.path.join(a.pubmedqa, "data", "test_ground_truth.json")))
    chosen = sorted(pick(list(test), key=lambda p: f"pubmedqa-{p}", n=N), key=int)
    out = []
    for pmid in chosen:
        r = data[pmid]
        assert r["final_decision"] == test[pmid]
        out.append({
            "goal_id": f"pubmedqa-{pmid}",
            "source": {"benchmark": "PubMedQA", "license": "MIT", "split": "pqa-l/test-retrieval",
                       "pmid": pmid, "year": r["YEAR"]},
            "family": "literature",
            "servers": SERVERS,
            "type": "read",
            "mutates": False,
            "difficulty": "L2",
            "turns": [r["QUESTION"]],
            "context": CONTEXT,
            "initial_state": "none (public PubMed index)",
            "reset": "none (read-only)",
            "ground_truth": {"kind": "exact", "fields": {"pmid": pmid, "final_decision": r["final_decision"]}},
            "verifier": {"kind": "exact_fields", "fields": ["pmid", "final_decision"],
                         "note": "pmid scores retrieval, final_decision scores the answer; pass needs both"},
            "expected_outcome": f"Cites PMID {pmid} and answers \"{r['final_decision']}\".",
        })
    write_jsonl(os.path.join(OUT, "tasks.jsonl"), out)
    c = collections.Counter(t["ground_truth"]["fields"]["final_decision"] for t in out)
    lines = [f"{len(out)} goals x {len(SERVERS)} server (pubmed) = {len(out)} tasks",
             f"test split: {len(test)} questions", "labels: " + ", ".join(f"{k} {v}" for k, v in sorted(c.items()))]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
