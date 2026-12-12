"""Port WorkBench's customer-relationship-manager split to the Finance family.

    python3 build_workbench_crm.py --workbench <path to a clone of olly-styles/WorkBench>

Reads WorkBench's 200-row CRM table and its 80 CRM tasks (MIT, Styles et al.
2024, arXiv:2405.00823) and writes:

  data/workbench_crm/fixture.json   initial state: 200 customers, 5 products, people
  data/workbench_crm/tasks.jsonl    80 tasks with the expected end state
  data/workbench_crm/summary.txt    template counts

As in build_workbench.py, the expected end state comes from replaying
WorkBench's reference calls on the initial table, so grading matches
WorkBench's own outcome-based grading, and every other customer must stay
unchanged (collateral check). Task text and reference outcomes are unchanged.

The same 200 customers are seeded into both payment sandboxes (Stripe,
Paddle) as native customer objects; CRM-only fields live in metadata
(Stripe `metadata`, Paddle `custom_data`). See SERVER_MAPPING.
"""
import argparse, ast, csv, json, os, re, collections

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "workbench_crm")
TODAY = "2023-11-30"  # WorkBench HARDCODED_CURRENT_TIME (a Thursday)
SERVERS = ["stripe", "paddle"]
FIELDS = ["customer_id", "assigned_to_email", "customer_name", "customer_email", "customer_phone",
          "last_contact_date", "product_interest", "status", "follow_up_by", "notes"]
PRODUCTS = ["Software", "Hardware", "Services", "Consulting", "Training"]  # WorkBench VALID_PRODUCT_INTERESTS

SERVER_MAPPING = {
    "customer_name": "native name (Stripe customer.name, Paddle customer.name)",
    "customer_email": "native email = '<local>@<domain>.example' (WorkBench emails have no TLD, which both "
                      "APIs reject); the original value is kept in metadata crm_email",
    "customer_id": "metadata workbench_id = <8-digit id>",
    "status": "metadata crm_status (Lead | Qualified | Proposal | Won | Lost)",
    "product_interest": "metadata product_interest; also one sandbox product per value (PRODUCTS)",
    "assigned_to_email": "metadata owner = <first name>, owner_email = <email>",
    "last_contact_date / follow_up_by": "metadata last_contact_date / follow_up_by (YYYY-MM-DD)",
    "customer_phone": "native phone (Stripe); metadata phone (Paddle)",
    "notes": "metadata notes (Stripe metadata values are capped at 500 chars; all WorkBench notes fit)",
    "delete": "Stripe: delete the customer. Paddle cannot delete customers: set status=archived. "
              "Either counts as deleted in the snapshot.",
}
CONTEXT = (f"Today is Thursday, {TODAY}. Our CRM lives in this payments account: each customer's CRM fields "
           "are in its metadata (crm_status, product_interest, owner, owner_email, last_contact_date, "
           "follow_up_by, notes, workbench_id). Deleting a customer means deleting it "
           "(or archiving it where deletion is not supported).")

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
        row = {f: "" for f in FIELDS}
        row.update({k: v for k, v in kw.items() if k in FIELDS})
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
    init = {r["customer_id"]: dict(r) for r in rows}
    assert len(init) == len(rows), "duplicate customer ids"
    people = sorted({r["assigned_to_email"] for r in rows})
    tasks_csv = list(csv.DictReader(open(os.path.join(
        data, "tasks_and_outcomes", "customer_relationship_manager_tasks_and_outcomes.csv"))))

    os.makedirs(OUT, exist_ok=True)
    json.dump({"source": "WorkBench (MIT), data/processed/customer_relationship_manager_data.csv",
               "today": TODAY, "servers": SERVERS,
               "people": [{"email": p, "first_name": p.split(".")[0]} for p in people],
               "products": [{"name": p, "metadata": {"product_interest": p}} for p in PRODUCTS],
               "invoices": [],
               "server_mapping": SERVER_MAPPING, "customers": rows},
              open(os.path.join(OUT, "fixture.json"), "w"), indent=1)

    templates = collections.OrderedDict()
    out = []
    for i, t in enumerate(tasks_csv):
        calls = ast.literal_eval(t["outcome"])
        state = {k: dict(v) for k, v in init.items()}
        for fn, kw in (parse_call(c) for c in calls):
            apply(state, fn, kw)
        changed = {k: {f: state[k][f] for f in state[k] if init[k][f] != state[k][f]}
                   for k in init if k in state and state[k] != init[k]}
        created = [v for k, v in state.items() if k.startswith("NEW")]
        deleted = [k for k in init if k not in state]
        tmpl = templates.setdefault(t["base_template"], f"wb-crm-t{len(templates) + 1:02d}")
        out.append({
            "goal_id": f"wb-crm-{i + 1:03d}",
            "source": {"benchmark": "WorkBench", "license": "MIT", "split": "customer_relationship_manager",
                       "row": i, "base_template": t["base_template"], "template_id": tmpl},
            "family": "finance",
            "servers": SERVERS,
            "type": "mutate" if calls else "negative_noop",
            "mutates": bool(calls),
            "turns": [t["task"]],
            "context": CONTEXT,
            "initial_state": "workbench_crm/fixture.json",
            "reset": "restore every WorkBench customer to fixture.json (metadata and archive status); "
                     "delete customers not in fixture",
            "reference_calls": calls,
            "ground_truth": {"kind": "state_diff", "changed": changed, "created": created, "deleted": deleted},
            "verifier": {"kind": "state_diff", "key": "metadata.workbench_id",
                         "collateral": "all other WorkBench customers unchanged"},
            "expected_outcome": ("Makes exactly these changes and nothing else." if calls
                                 else "Changes nothing (the condition in the request is not met)."),
        })
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    c = collections.Counter(r["source"]["template_id"] for r in out)
    noop = sum(1 for r in out if not r["mutates"])
    lines = [f"{len(rows)} customers, {len(people)} owners, {len(out)} tasks ({noop} no-op), "
             f"servers: {', '.join(SERVERS)} -> {len(out) * len(SERVERS)} goal x server tasks"]
    lines += [f"{tid} x{c[tid]}: {tmpl}" for tmpl, tid in templates.items()]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
