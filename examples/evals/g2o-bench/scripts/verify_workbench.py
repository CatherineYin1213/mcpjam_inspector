"""End-state verifier for WorkBench project-management tasks.

Input: a snapshot of the server after the agent ran, normalised to WorkBench
fields, as JSON: {"<workbench_id>": {"task_name", "assigned_to_email" or
"owner", "list_name", "due_date", "board"}, ...}. Extra keys = created issues
(use "new:<server key>").

  python3 sources/verify_workbench.py --task wb-pm-033 --snapshot snap.json

Pass = every expected change is present AND nothing else changed (collateral).
"""
import argparse, json, pathlib
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIELDS = ["task_name", "assigned_to_email", "list_name", "due_date", "board"]


def first(email):
    return email.split(".")[0] if email else None


def norm(rec):
    r = dict(rec)
    # servers carry the owner as a first-name label; compare on first name
    if "owner" in r and "assigned_to_email" not in r:
        owner = r.pop("owner")
        r["assigned_to_email"] = owner.removeprefix("owner:") if owner else None
    else:
        r["assigned_to_email"] = first(r.get("assigned_to_email"))
    return r


def verify(task, fixture, snapshot, scope=None):
    init = {t["task_id"]: norm(t) for t in fixture["tasks"]
            if scope is None or t["task_id"] in scope}
    snap = {k: norm(v) for k, v in snapshot.items()}
    gt = task["ground_truth"]
    exp = {k: {f: (first(v) if f == "assigned_to_email" else v) for f, v in ch.items()}
           for k, ch in gt["changed"].items()}
    errors, collateral = [], []
    for tid in sorted((set(exp) | set(gt.get("deleted", []))) - set(init)):
        errors.append(f"{tid} not in the loaded fixture")
    for tid, base in init.items():
        if tid not in snap:
            if tid not in gt.get("deleted", []):
                collateral.append(f"{tid} missing")
            continue
        for f in FIELDS:
            want = exp.get(tid, {}).get(f, base.get(f))
            got = snap[tid].get(f)
            if got != want:
                (errors if f in exp.get(tid, {}) else collateral).append(
                    f"{tid}.{f}: expected {want!r}, got {got!r}")
    for tid in gt.get("deleted", []):
        if tid in snap:
            errors.append(f"{tid} should be deleted")
    created = [k for k in snap if k not in init]
    if len(created) != len(gt.get("created", [])):
        errors.append(f"created {len(created)} issues, expected {len(gt.get('created', []))}")
    else:
        # Server-assigned keys vary. Compare field values and preserve duplicates.
        def signature(row):
            return tuple(row.get(field) for field in FIELDS)

        expected = Counter(signature(norm(row)) for row in gt.get("created", []))
        actual = Counter(signature(snap[key]) for key in created)
        if expected != actual:
            errors.append(f"{sum((expected - actual).values())} created issues have incorrect fields")
    return {"goal_id": task["goal_id"], "pass": not errors and not collateral,
            "missing_or_wrong": errors, "collateral": collateral}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    ap.add_argument("--snapshot", required=True)
    ap.add_argument("--id-map", help="e.g. data/workbench/id_map_linear_wb.json; limits the check to imported rows")
    a = ap.parse_args()
    tasks = {json.loads(l)["goal_id"]: json.loads(l)
             for l in open(ROOT / "data/workbench/tasks.jsonl")}
    fixture = json.load(open(ROOT / "data/workbench/fixture.json"))
    snap = json.load(open(a.snapshot))
    scope = set(json.load(open(a.id_map))["id_map"]) if a.id_map else None
    print(json.dumps(verify(tasks[a.task], fixture, snap, scope), indent=2))
