"""Convert DiagramGenBenchmark (DiagramAgent, CVPR 2025) graph diagrams into Visual-family tasks.

    python3 build_diagramgen.py --diagramgen <path to DiagramGeneration.json> [--limit 40]

DiagramGenBenchmark (Wei et al., "From Words to Structured Visuals", CVPR 2025,
arXiv:2411.11916; dataset OpenRaiser/DiagramGen on Hugging Face, Apache-2.0,
gated: accept the terms on the dataset page, then download
DiagramGeneration.json) pairs a text instruction with reference diagram code.

We keep the instruction text unchanged and turn the reference code into a
scene check: the labels and directed edges that must appear on the canvas.
Only items whose reference code is Graphviz DOT are used (flowcharts,
directed graphs, mind maps), because their nodes and edges parse
deterministically; LaTeX/TikZ, charts and tables are skipped. The selection
rule is fixed: test-split DOT items in file order, first --limit kept.

Writes data/diagramgen/tasks.jsonl and data/diagramgen/summary.txt.
"""
import argparse, collections, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "diagramgen")
SERVERS = ["excalidraw", "drawio"]
QUERY_KEYS = ("query", "instruction", "prompt", "input", "question", "text")
CODE_KEYS = ("code", "reference_code", "answer", "output", "target", "dot")

ID = r'(?:"(?:[^"\\]|\\.)*"|[A-Za-z_][\w.]*|-?\d+(?:\.\d+)?)'
ATTRS = r"(?:\s*\[(?P<attrs>[^\]]*)\])?"
EDGE = re.compile(rf"(?P<chain>{ID}(?:\s*-[->]\s*{ID})+){ATTRS}\s*;?")
NODE = re.compile(rf"^\s*(?P<id>{ID}){ATTRS}\s*;?\s*$")
LABEL = re.compile(r'label\s*=\s*("(?:[^"\\]|\\.)*"|<[^>]*>|[^,\]\s]+)')
KEYWORDS = {"graph", "digraph", "subgraph", "node", "edge", "strict", "rankdir", "rank", "size", "splines"}


def unq(s):
    s = s.strip()
    if s.startswith('"') and s.endswith('"'):
        s = s[1:-1].replace('\\"', '"')
    if s.startswith("<") and s.endswith(">"):
        s = re.sub(r"<[^>]+>", " ", s[1:-1])
    return re.sub(r"\s+", " ", s.replace("\\n", " ").replace("\\l", " ")).strip()


def parse_dot(code):
    """Returns (labels by node id, directed edges as (from_label, to_label), directed?)."""
    body = re.sub(r"//[^\n]*|/\*.*?\*/|^\s*#[^\n]*", "", code, flags=re.S | re.M)
    directed = bool(re.search(r"\bdigraph\b", body))
    if "{" in body:
        body = body[body.index("{") + 1:body.rindex("}") if "}" in body else None]
    labels, edges = {}, []
    for stmt in re.split(r"[;\n{}]", body):
        stmt = stmt.strip()
        if re.match(r"subgraph\b", stmt):
            continue
        if not stmt or "=" in stmt.split("[")[0]:
            continue
        m = EDGE.fullmatch(stmt) or EDGE.match(stmt)
        if m and re.search(r"-[->]", m.group("chain")):
            ids = [unq(x) for x in re.split(r"\s*-[->]\s*", m.group("chain"))]
            for i in ids:
                labels.setdefault(i, i)
            edges += list(zip(ids, ids[1:]))
            continue
        m = NODE.match(stmt)
        if m and unq(m.group("id")).lower() not in KEYWORDS:
            nid = unq(m.group("id"))
            lab = LABEL.search(m.group("attrs") or "")
            labels[nid] = unq(lab.group(1)) if lab else labels.get(nid, nid)
    named = [(labels[a], labels[b]) for a, b in edges]
    return labels, list(dict.fromkeys(named)), directed


def pick(rec, keys):
    for k in keys:
        if isinstance(rec.get(k), str) and rec[k].strip():
            return k, rec[k]
    return None, None


def records(path):
    data = json.load(open(path))
    if isinstance(data, dict):
        data = data.get("test") or data.get("data") or next(v for v in data.values() if isinstance(v, list))
    return data


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--diagramgen", required=True, help="DiagramGeneration.json from OpenRaiser/DiagramGen")
    ap.add_argument("--limit", type=int, default=40)
    a = ap.parse_args()
    out, skipped = [], collections.Counter()
    for row, rec in enumerate(records(a.diagramgen)):
        qk, query = pick(rec, QUERY_KEYS)
        ck, code = pick(rec, CODE_KEYS)
        if not query or not code:
            skipped["no query/code field"] += 1
            continue
        if not re.search(r"\b(di)?graph\b[^{]*\{", code):
            skipped["not DOT"] += 1
            continue
        labels, edges, directed = parse_dot(code)
        real = [l for l in dict.fromkeys(labels.values()) if l]
        if len(real) < 3 or not edges:
            skipped["fewer than 3 labels or no edges"] += 1
            continue
        out.append({
            "goal_id": f"diagramgen-{row:04d}",
            "source": {"benchmark": "DiagramGenBenchmark", "license": "Apache-2.0", "split": "test",
                       "row": row, "category": rec.get("category") or rec.get("type"),
                       "query_field": qk, "code_field": ck},
            "family": "visual",
            "servers": SERVERS,
            "type": "visual",
            "mutates": True,
            "turns": [query.strip()],
            "context": "Draw the diagram on the canvas with the connected diagram tool.",
            "initial_state": "empty canvas",
            "reset": "start each run on a new empty canvas or file",
            "reference_code": code,
            "ground_truth": {"kind": "scene", "labels": real,
                             "edges": [list(e) for e in edges], "directed": directed},
            "verifier": {"kind": "scene_check", "label_match": "case-insensitive, whitespace-normalized substring",
                         "edge_match": "arrow (or line, if undirected) between the shapes holding the two labels",
                         "min_label_recall": 1.0, "min_edge_recall": 1.0},
            "expected_outcome": "The canvas contains every reference label and every reference connection.",
        })
        if len(out) >= a.limit:
            break
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    lines = [f"{len(out)} tasks from {a.diagramgen}", f"servers: {', '.join(SERVERS)}",
             "skipped: " + ", ".join(f"{k} {v}" for k, v in skipped.items())]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
