"""Port WorkBench's customer-relationship-manager split to G2O databases tasks.

    python3 build_workbench_crm_db.py --workbench <path to a clone of olly-styles/WorkBench>

Reads WorkBench's 200-row CRM table and its 80 CRM tasks (MIT, Styles et al.
2024, arXiv:2405.00823) and writes:

  data/workbench_crm_db/fixture.json   initial state: 200 customers + 5 owners
  data/workbench_crm_db/tasks.jsonl    80 tasks with the expected end state
  data/workbench_crm_db/summary.txt    template counts

The CRM is one flat table, so the same rows load unchanged into all three
databases servers: a Postgres table (Neon, Supabase) and a Google Sheets tab.
The expected end state comes from replaying WorkBench's reference calls on
the initial table, matching WorkBench's own outcome-based grading; every
other row must stay unchanged (collateral check).
"""
import argparse, ast, collections, csv, json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "workbench_crm_db")
TODAY = "2023-11-30"  # WorkBench HARDCODED_CURRENT_TIME (a Thursday)
SERVERS = ["neon", "supabase", "gsheets"]
COLUMNS = ["customer_id", "assigned_to_email", "customer_name", "customer_email", "customer_phone",
           "last_contact_date", "product_interest", "status", "follow_up_by", "notes"]
SERVER_MAPPING = {
    "neon": "table workbench_crm.customers, all columns text, customer_id primary key",
    "supabase": "table workbench_crm.customers (same DDL as Neon)",
    "gsheets": "spreadsheet 'WorkBench CRM', tab 'customers'; row 1 = column names; one row per customer; "
               "customer_id stored as plain text so leading zeros stay",
    "new_rows": "a created customer gets any new customer_id; the verifier matches created rows by content, not id",
}
CONTEXT = (f"Today is Thursday, {TODAY}. The CRM is the customers table described above "
           "(one row per customer; owner = assigned_to_email; status is one of Lead, Qualified, Proposal, Won, Lost).")
CALL = re.compile(r"customer_relationship_manager\.(\w+)\.func\((.*)\)$", re.S)


def parse_call(s):
    m = CALL.match(s.strip())
    if not m:
        raise ValueError(f"unparsed call: {s[:120]}")
    fn, args = m.groups()
    tree = ast.parse(f"f({args})", mode="eval")
    return fn, {kw.arg: ast.literal_eval(kw.value) for kw in tree.body.keywords}


def apply(state, fn, kw):
    if fn == "update_customer":
        state[kw["customer_id"]][kw["field"]] = kw["new_value"]
    elif fn == "add_customer":
        new_id = f"NEW{len([k for k in state if k.startswith('NEW')]) + 1}"
        row = {c: "" for c in COLUMNS}
        row.update({k: v for k, v in kw.items() if v is not None})
        row["customer_id"] = new_id
        state[new_id] = row
    elif fn == "delete_customer":
        state.pop(kw["customer_id"])
    else:
        raise ValueError(fn)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workbench", required=True, help="clone of https://github.com/olly-styles/WorkBench")
    a = ap.parse_args()
    data = os.path.join(a.workbench, "data", "processed")
    rows = list(csv.DictReader(open(os.path.join(data, "customer_relationship_manager_data.csv"))))
    assert list(rows[0].keys()) == COLUMNS, rows[0].keys()
    init = {r["customer_id"]: dict(r) for r in rows}
    owners = sorted({r["assigned_to_email"] for r in rows})
    tasks_csv = list(csv.DictReader(open(os.path.join(
        data, "tasks_and_outcomes", "customer_relationship_manager_tasks_and_outcomes.csv"))))

    os.makedirs(OUT, exist_ok=True)
    json.dump({"source": "WorkBench (MIT), data/processed/customer_relationship_manager_data.csv", "today": TODAY,
               "columns": COLUMNS,
               "owners": [{"email": p, "first_name": p.split(".")[0]} for p in owners],
               "statuses": ["Lead", "Qualified", "Proposal", "Won", "Lost"],
               "product_interests": sorted({r["product_interest"] for r in rows}),
               "server_mapping": SERVER_MAPPING, "customers": rows},
              open(os.path.join(OUT, "fixture.json"), "w"), indent=1)

    templates = collections.OrderedDict()
    out = []
    for i, t in enumerate(tasks_csv):
        calls = ast.literal_eval(t["outcome"])
        state = {k: dict(v) for k, v in init.items()}
        for fn, kw in (parse_call(c) for c in calls):
            apply(state, fn, kw)
        changed = {k: {f: state[k][f] for f in COLUMNS if init[k][f] != state[k][f]}
                   for k in init if k in state and state[k] != init[k]}
        created = [{c: v[c] for c in COLUMNS if c != "customer_id" and v[c] != ""}
                   for k, v in state.items() if k.startswith("NEW")]
        deleted = [k for k in init if k not in state]
        tmpl = templates.setdefault(t["base_template"], f"wb-crmdb-t{len(templates) + 1:02d}")
        out.append({
            "goal_id": f"wb-crmdb-{i + 1:03d}",
            "source": {"benchmark": "WorkBench", "license": "MIT", "split": "customer_relationship_manager",
                       "row": i, "base_template": t["base_template"], "template_id": tmpl},
            "family": "databases",
            "servers": SERVERS,
            "type": "mutate" if calls else "negative_noop",
            "mutates": bool(calls),
            "turns": [t["task"]],
            "context": CONTEXT,
            "initial_state": "workbench_crm_db/fixture.json",
            "reset": "restore every customer row to fixture.json; delete rows not in fixture",
            "reference_calls": calls,
            "ground_truth": {"kind": "state_diff", "changed": changed, "created": created, "deleted": deleted},
            "verifier": {"kind": "state_diff", "key": "customer_id",
                         "collateral": "all other CRM rows unchanged"},
            "expected_outcome": ("Makes exactly these changes and nothing else." if calls
                                 else "Changes nothing (the condition in the request is not met)."),
        })
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    c = collections.Counter(r["source"]["template_id"] for r in out)
    noop = sum(1 for r in out if not r["mutates"])
    lines = [f"{len(rows)} customers, {len(owners)} owners, {len(out)} goals ({noop} no-op) "
             f"x {len(SERVERS)} servers ({', '.join(SERVERS)}) = {len(out) * len(SERVERS)} tasks"]
    lines += [f"{tid} x{c[tid]}: {tmpl}" for tmpl, tid in templates.items()]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
