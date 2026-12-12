"""Build the merged dataset indexes.

    python3 build_index.py

dataset_v1  WorkBench-PM (50-goal subset) + MCPMark Notion/GitHub. Unchanged from the first release.
dataset_v2  v1 plus the remaining server families (databases, communication, literature,
            finance, web search, visual, cloud).

Every goal gets a `split`:
  main      reused from a published benchmark with its task text and outcome unchanged
  extended  a published benchmark adapted to a new setting (for example PubMedQA as retrieval)
  authored  written by us (benchmark: g2o-authored); never mixed into main numbers

Outputs per version: goals.jsonl (one row per goal), tasks.jsonl (one row per goal x server),
summary.md. A goal runs once on each server in its `servers` list. A goal whose upstream task
spans several domains (WorkBench multi-domain email + calendar) runs once on all of them together;
its task row has server "gmail+gcalendar".
"""
import json, os, collections

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
DATA = os.path.join(ROOT, "data")
COMMON = ["goal_id", "source", "family", "type", "mutates", "turns", "context", "initial_state", "reset",
          "ground_truth", "verifier", "expected_outcome"]

# Files written before goals carried a `servers` list.
LEGACY_SERVERS = {"workbench": ["linear_wb", "jira", "github"]}

V1 = [("workbench/tasks_50.jsonl", "main"), ("mcpmark/tasks.jsonl", "main")]
V2 = V1 + [
    ("mcpmark_postgres/tasks.jsonl", "main"),
    ("workbench_crm_db/tasks.jsonl", "main"),
    ("workbench_comm/tasks_75.jsonl", "main"),  # fixed 75-goal subset, see make_subset_comm.py
    ("workbench_crm/tasks.jsonl", "main"),
    ("litsearch/tasks.jsonl", "main"),
    ("pubmedqa/tasks.jsonl", "extended"),       # retrieval setting is our adaptation
    ("simpleqa/tasks.jsonl", "main"),
    ("frames/tasks.jsonl", "main"),
    ("diagramgen/tasks.jsonl", "main"),         # present only after build_diagramgen.py has run
    ("g2o_authored/tasks.jsonl", "authored"),
]


def load(rel):
    p = os.path.join(DATA, rel)
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else None


def servers_of(g, rel):
    if g.get("servers"):
        return g["servers"]
    if g["source"]["benchmark"] == "MCPMark":
        return [g["source"]["service"]]
    return LEGACY_SERVERS[rel.split("/")[0]]


def build(name, sources, legacy=False):
    out = os.path.join(DATA, name)
    os.makedirs(out, exist_ok=True)
    goals, tasks, missing = [], [], []
    for rel, split in sources:
        rows = load(rel)
        if rows is None:
            missing.append(rel)
            continue
        for g in rows:
            srv = servers_of(g, rel)
            row = {k: g.get(k) for k in COMMON}
            if not legacy:
                row.update({"servers": srv, "split": split})
            goals.append(dict(row, _file=rel, _split=split, _family=g["family"]))
            joint = len(g["source"].get("domains") or []) > 1
            for s in (["+".join(srv)] if joint else srv):
                t = {"task_id": f"{g['goal_id']}@{s}", "goal_id": g["goal_id"], "server": s,
                     "benchmark": g["source"]["benchmark"], "mutates": g["mutates"]}
                if not legacy:
                    t.update({"family": g["family"], "split": split})
                tasks.append(dict(t, _split=split, _family=g["family"]))
    ids = [g["goal_id"] for g in goals]
    assert len(ids) == len(set(ids)), "duplicate goal_id"
    with open(os.path.join(out, "goals.jsonl"), "w") as f:
        for g in goals:
            f.write(json.dumps({k: v for k, v in g.items() if not k.startswith("_")}, ensure_ascii=False) + "\n")
    with open(os.path.join(out, "tasks.jsonl"), "w") as f:
        for t in tasks:
            f.write(json.dumps({k: v for k, v in t.items() if not k.startswith("_")}) + "\n")

    main_g = [g for g in goals if g["_split"] == "main"]
    main_t = [t for t in tasks if t["_split"] == "main"]
    md = [f"# G2O {name.replace('_', ' ')}", "",
          f"{len(goals)} goals, {len(tasks)} goal x server tasks "
          f"(main split: {len(main_g)} goals, {len(main_t)} tasks).", "",
          "| Family | Source | Split | Goals | Mutates state | Servers | Tasks |",
          "|---|---|---|---|---|---|---|"]
    by = collections.OrderedDict()
    for g in goals:
        by.setdefault((g["_family"], g["source"]["benchmark"], g["_split"], g["_file"]), []).append(g)
    for (fam, bench, split, rel), gs in by.items():
        ids_ = {g["goal_id"] for g in gs}
        ts = [t for t in tasks if t["goal_id"] in ids_]
        srv = sorted({t["server"] for t in ts})
        md.append(f"| {fam} | {bench} | {split} | {len(gs)} | {sum(g['mutates'] for g in gs)} | "
                  f"{', '.join(srv)} | {len(ts)} |")
    md += ["", "Per family (main split):", ""]
    fam_g = collections.Counter(g["_family"] for g in main_g)
    fam_t = collections.Counter(t["_family"] for t in main_t)
    md += [f"- {f}: {fam_g[f]} goals, {fam_t[f]} tasks" for f in fam_g]
    md += ["", "Per server (all splits):", ""]
    md += [f"- {s}: {n}" for s, n in sorted(collections.Counter(t["server"] for t in tasks).items())]
    if missing:
        md += ["", "Not built yet (skipped): " + ", ".join(missing)]
    open(os.path.join(out, "summary.md"), "w").write("\n".join(md) + "\n")
    print("\n".join(md) + "\n")


def main():
    build("dataset_v1", V1, legacy=True)  # keeps the released v1 files byte-identical
    build("dataset_v2", V2)


if __name__ == "__main__":
    main()
