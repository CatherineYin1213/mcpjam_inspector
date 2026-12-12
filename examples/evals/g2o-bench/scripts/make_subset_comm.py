"""Select the fixed Communication subset from data/workbench_comm/tasks.jsonl.

Rule: for every template, keep its first 3 tasks in upstream row order. If a
template has no-op tasks and none of the 3 is a no-op, replace the third
with the template's first no-op, so no-op coverage follows the full set.
25 templates x 3 = 75 tasks. Writes data/workbench_comm/tasks_75.jsonl.
"""
import collections, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
PER_TEMPLATE = 3


def main():
    tasks = [json.loads(l) for l in open(ROOT / "data/workbench_comm/tasks.jsonl")]
    by_t = collections.OrderedDict()
    for t in tasks:
        by_t.setdefault(t["source"]["template_id"], []).append(t)
    kept = []
    for group in by_t.values():
        pick = group[:PER_TEMPLATE]
        noops = [t for t in group if not t["mutates"]]
        if noops and not any(not t["mutates"] for t in pick):
            pick[-1] = noops[0]
        kept += pick
    with open(ROOT / f"data/workbench_comm/tasks_{len(kept)}.jsonl", "w") as f:
        for t in kept:
            f.write(json.dumps(t, ensure_ascii=False) + "\n")
    c = collections.Counter(s for t in kept for s in t["servers"])
    print(len(kept), "tasks;", sum(not t["mutates"] for t in kept), "no-op;", dict(c))


if __name__ == "__main__":
    main()
