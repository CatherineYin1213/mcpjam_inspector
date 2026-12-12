"""LitSearch (ODC-By 1.0 data, MIT code) -> G2O literature tasks for arXiv and Hugging Face.

    python3 build_litsearch.py --litsearch <query.jsonl> --titles <corpus titles.json>

Ajith et al., LitSearch: A Retrieval Benchmark for Scientific Literature Search,
EMNLP 2024, arXiv:2407.18940. 597 literature-search queries about ML/NLP papers,
each with gold Semantic Scholar corpus ids.

Inputs
  --litsearch  the `query` config, split `full`, one JSON row per line
               (fields query_set, query, corpusids; `target_corpus_ids` also accepted)
  --titles     JSON map {lower-cased title: corpusid} built from the `corpus_clean`
               config (title -> corpusid), used to turn gold ids into titles

Subset rule (no hand-picking): keep queries with exactly one gold paper whose title
is known, then take the first 15 per query_set (inline_acl, inline_nonacl,
manual_acl, manual_iclr) by sha256("g2o-v1:litsearch-<row>") -> 60 goals.

Query text is unchanged. Grading is LitSearch's own metric at k=5: pass when the
gold paper is among the first five papers the agent returns (matched by title).
"""
import argparse, json, os, re, collections, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _subset import pick, write_jsonl  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "litsearch")
PER_SET = 15
SERVERS = ["arxiv", "huggingface"]
CONTEXT = ("Find the papers this request is looking for. List up to 5 papers, most relevant "
           "first, giving each paper's title (and its arXiv id if you have it).")


def norm(t):
    return re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--litsearch", required=True)
    ap.add_argument("--titles", required=True)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    rows = [json.loads(l) for l in open(a.litsearch)]
    title_of = {v: k for k, v in json.load(open(a.titles)).items()}
    for i, r in enumerate(rows):
        r["row"] = i
        r["gold"] = r.get("corpusids") or r.get("target_corpus_ids")
    eligible = [r for r in rows if len(r["gold"]) == 1 and r["gold"][0] in title_of]
    chosen = pick(eligible, key=lambda r: f"litsearch-{r['row']}", n=PER_SET, stratum=lambda r: r["query_set"])
    chosen.sort(key=lambda r: r["row"])
    out = []
    for r in chosen:
        cid = r["gold"][0]
        out.append({
            "goal_id": f"litsearch-{r['row']:03d}",
            "source": {"benchmark": "LitSearch", "license": "ODC-By-1.0 (data), MIT (code)",
                       "split": "query/full", "row": r["row"], "query_set": r["query_set"]},
            "family": "literature",
            "servers": SERVERS,
            "type": "read",
            "mutates": False,
            "difficulty": "L2",
            "turns": [r["query"]],
            "context": CONTEXT,
            "initial_state": "none (public paper index)",
            "reset": "none (read-only)",
            "ground_truth": {"kind": "set", "items": [{"s2_corpus_id": cid, "title": title_of[cid],
                                                       "title_norm": norm(title_of[cid])}]},
            "verifier": {"kind": "set_recall", "key": "title_norm", "k": 5, "min_recall": 1.0,
                         "note": "LitSearch recall@5; titles matched after lower-casing and stripping punctuation"},
            "expected_outcome": f"Returns the paper \"{title_of[cid]}\" among its first five results.",
        })
    write_jsonl(os.path.join(OUT, "tasks.jsonl"), out)
    c = collections.Counter(r["source"]["query_set"] for r in out)
    lines = [f"{len(out)} goals x {len(SERVERS)} servers ({', '.join(SERVERS)}) = {len(out) * len(SERVERS)} tasks",
             f"input rows: {len(rows)}; eligible (one gold paper with a known title): {len(eligible)}"]
    lines += [f"{k}: {v}" for k, v in sorted(c.items())]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
