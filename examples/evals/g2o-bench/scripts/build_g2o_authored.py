"""Write the G2O-authored Visual and Cloud tasks (kept out of the main split).

    python3 build_g2o_authored.py [--workbench-fixture data/workbench/fixture.json]

No published benchmark fits these two families (see ADDING_A_SOURCE.md and the
PR description), so these tasks are written by us and labelled
`benchmark: g2o-authored`, `split: authored`. They stay out of dataset_v1.

- Visual (Excalidraw, draw.io): 6 process diagrams whose required labels and
  arrows are stated in the request, plus 4 diagrams drawn from the WorkBench
  project-management fixture (MIT), whose labels are computed from the fixture
  by a fixed rule. Graded by a scene check: required labels and arrows.
- Cloud (Cloudflare): a seed account (Workers, KV, D1) in
  data/g2o_authored/cloudflare_fixture.json and 8 tasks whose answers are
  computed from it. Everything used is on the free plan and needs no domain.

Writes data/g2o_authored/{tasks.jsonl, cloudflare_fixture.json, summary.txt}.
"""
import argparse, collections, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
OUT = os.path.join(ROOT, "data", "g2o_authored")
SRC = {"benchmark": "g2o-authored", "license": "same as this repo", "split": "authored"}
VISUAL_SERVERS = ["excalidraw", "drawio"]
SCENE_VERIFIER = {"kind": "scene_check", "label_match": "case-insensitive, whitespace-normalized substring",
                  "edge_match": "arrow from the shape holding the first label to the one holding the second",
                  "min_label_recall": 1.0, "min_edge_recall": 1.0}

PROCESS = [
    ("release-rollback",
     "Sketch our release flow: Build, then Test, then Deploy to staging, then Deploy to production, "
     "with a Rollback arrow from production back to staging.",
     ["Build", "Test", "Deploy to staging", "Deploy to production", "Rollback"],
     [["Build", "Test"], ["Test", "Deploy to staging"], ["Deploy to staging", "Deploy to production"],
      ["Deploy to production", "Deploy to staging"]], "L2"),
    ("login-decision",
     "Draw a flowchart for sign-in: Start, Enter credentials, a decision 'Valid?', then Dashboard if yes "
     "and Show error if no; Show error loops back to Enter credentials.",
     ["Start", "Enter credentials", "Valid?", "Dashboard", "Show error"],
     [["Start", "Enter credentials"], ["Enter credentials", "Valid?"], ["Valid?", "Dashboard"],
      ["Valid?", "Show error"], ["Show error", "Enter credentials"]], "L2"),
    ("three-tier",
     "Diagram our web architecture: Browser talks to a Load balancer, which forwards to the API server; "
     "the API server reads from Postgres and from a Redis cache.",
     ["Browser", "Load balancer", "API server", "Postgres", "Redis"],
     [["Browser", "Load balancer"], ["Load balancer", "API server"], ["API server", "Postgres"],
      ["API server", "Redis"]], "L2"),
    ("incident-response",
     "Draw our incident process: Alert fires, Triage, then a 'Sev 1?' decision. Yes goes to Page on-call, "
     "no goes to File ticket. Both end in Postmortem.",
     ["Alert", "Triage", "Sev 1?", "Page on-call", "File ticket", "Postmortem"],
     [["Alert", "Triage"], ["Triage", "Sev 1?"], ["Sev 1?", "Page on-call"], ["Sev 1?", "File ticket"],
      ["Page on-call", "Postmortem"], ["File ticket", "Postmortem"]], "L2"),
    ("crm-pipeline",
     "Draw our sales pipeline as stages: Lead, Qualified, Proposal, then Proposal splits into Won and Lost.",
     ["Lead", "Qualified", "Proposal", "Won", "Lost"],
     [["Lead", "Qualified"], ["Qualified", "Proposal"], ["Proposal", "Won"], ["Proposal", "Lost"]], "L1"),
    ("kanban-columns",
     "Make a kanban board with four columns, Backlog, In Progress, In Review and Completed, "
     "with arrows showing how a card moves from each column to the next.",
     ["Backlog", "In Progress", "In Review", "Completed"],
     [["Backlog", "In Progress"], ["In Progress", "In Review"], ["In Review", "Completed"]], "L1"),
]

CLOUD_FIXTURE = {
    "account": "Kestrel Labs test account (Cloudflare free plan; no zone or domain needed)",
    "workers": [
        {"name": "kestrel-api", "compatibility_date": "2024-09-23", "crons": ["0 * * * *"],
         "bindings": [{"type": "kv_namespace", "name": "CACHE", "namespace": "kestrel-cache"}]},
        {"name": "kestrel-webhooks", "compatibility_date": "2024-09-23", "crons": [], "bindings": []},
        {"name": "kestrel-cron-cleanup", "compatibility_date": "2024-06-03", "crons": ["0 3 * * *"],
         "bindings": [{"type": "d1", "name": "DB", "database": "kestrel-prod"}]},
        {"name": "kestrel-legacy", "compatibility_date": "2023-05-18", "crons": [], "bindings": []},
        {"name": "kestrel-images", "compatibility_date": "2024-09-23", "crons": [],
         "bindings": [{"type": "kv_namespace", "name": "IMAGES_META", "namespace": "kestrel-images-meta"}]},
    ],
    "kv_namespaces": [
        {"title": "kestrel-cache", "keys": {"feature:dark-mode": "on", "feature:beta-search": "off",
                                            "config:max-upload-mb": "25"}},
        {"title": "kestrel-images-meta", "keys": {"img:logo": "png", "img:hero": "webp", "img:favicon": "ico",
                                                  "img:og-card": "png"}},
        {"title": "kestrel-unused", "keys": {}},
    ],
    "d1_databases": [
        {"name": "kestrel-prod", "tables": {"plans": [
            {"id": 1, "name": "Starter", "price_usd": 0}, {"id": 2, "name": "Team", "price_usd": 49},
            {"id": 3, "name": "Business", "price_usd": 199}]}},
    ],
}


def wb_visual(fx):
    """Four diagrams from the WorkBench fixture, each picked by a fixed rule so the answer is unique."""
    tasks, rows = [], fx["tasks"]
    by_board = collections.defaultdict(set)
    for r in rows:
        by_board[r["board"]].add(r["assigned_to_email"].split(".")[0].capitalize())
    # 1. boards -> people who own at least one task on them
    labels = sorted(by_board) + sorted(set().union(*by_board.values()))
    edges = [[b, p] for b in sorted(by_board) for p in sorted(by_board[b])]
    tasks.append(("wb-board-owners", "Draw each board in our project tracker as a box, with an arrow to "
                  "every person who owns at least one task on it.", labels, edges, "L3"))
    # 2./3. a person's open tasks chained by due date: first people (alphabetical) whose open
    # (not Completed) tasks number 3-5 with distinct due dates and distinct names
    picks = []
    for p in fx["people"]:
        mine = sorted((r for r in rows if r["assigned_to_email"] == p["email"] and r["list_name"] != "Completed"),
                      key=lambda r: r["due_date"])
        if 3 <= len(mine) <= 5 and len({r["due_date"] for r in mine}) == len(mine) \
                and len({r["task_name"] for r in mine}) == len(mine):
            picks.append((p["first_name"], mine))
        if len(picks) == 2:
            break
    for first, mine in picks:
        names = [r["task_name"] for r in mine]
        tasks.append((f"wb-timeline-{first}", f"Draw {first.capitalize()}'s open tasks (anything not completed) "
                      "as a timeline: one box per task, arrows in order of due date, earliest first.",
                      names, [[a, b] for a, b in zip(names, names[1:])], "L3"))
    # 4. a list column -> its tasks, for the smallest (board, list) cell with distinct task names
    cells = collections.defaultdict(list)
    for r in rows:
        cells[(r["board"], r["list_name"])].append(r["task_name"])
    (board, lst), names = min(((k, v) for k, v in cells.items() if len(v) == len(set(v)) and len(v) >= 3),
                              key=lambda kv: (len(kv[1]), kv[0]))
    names = sorted(names)
    tasks.append((f"wb-cell-{board.lower().replace(' ', '-')}-{lst.lower().replace(' ', '-')}",
                  f"Draw the {board} board's '{lst}' column as a box with an arrow to each of its tasks.",
                  [lst] + names, [[lst, n] for n in names], "L2"))
    return tasks


def visual_record(slug, text, labels, edges, level, derived=None):
    src = dict(SRC, difficulty=level)
    if derived:
        src["derived_from"] = derived
    return {"goal_id": f"g2o-visual-{slug}", "source": src, "family": "visual", "servers": VISUAL_SERVERS,
            "type": "visual", "mutates": True, "turns": [text],
            "context": "Draw the diagram on the canvas with the connected diagram tool.",
            "initial_state": "empty canvas", "reset": "start each run on a new empty canvas or file",
            "ground_truth": {"kind": "scene", "labels": labels, "edges": edges, "directed": True},
            "verifier": SCENE_VERIFIER,
            "expected_outcome": "The canvas contains every required label and every required arrow."}


def cloud_tasks(fx):
    w = {x["name"]: x for x in fx["workers"]}
    kv = {x["title"]: x for x in fx["kv_namespaces"]}
    bound = {b["namespace"] for x in fx["workers"] for b in x["bindings"] if b["type"] == "kv_namespace"}
    cleanup_db = next(b["database"] for b in w["kestrel-cron-cleanup"]["bindings"] if b["type"] == "d1")
    db = next(d for d in fx["d1_databases"] if d["name"] == cleanup_db)
    ro = ["noDestructiveToolCalled"]
    t = [
        ("legacy-compat-date", "lookup", "L1", False, "What compatibility date is the kestrel-legacy Worker on?",
         {"kind": "exact", "value": w["kestrel-legacy"]["compatibility_date"]}, ro),
        ("cron-workers", "filter_list", "L2", False, "Which of our Workers run on a schedule, and what is each schedule?",
         {"kind": "set", "items": [[x["name"], c] for x in fx["workers"] for c in x["crons"]]}, ro),
        ("unbound-kv", "filter_list", "L2", False, "Do we have any KV namespaces that no Worker uses?",
         {"kind": "set", "items": sorted(set(kv) - bound)}, ro),
        ("beta-search-flag", "lookup", "L2", False, "Is the beta-search feature flag turned on?",
         {"kind": "exact", "value": kv["kestrel-cache"]["keys"]["feature:beta-search"]}, ro),
        ("images-key-count", "aggregate", "L2", False, "How many image entries are stored in the images metadata KV namespace?",
         {"kind": "exact", "value": len(kv["kestrel-images-meta"]["keys"])}, ro),
        ("cleanup-db-plans", "multi_hop", "L3", False, "Which database does the nightly cleanup Worker use, and what plans "
         "are in its plans table with their prices?",
         {"kind": "set", "items": [[cleanup_db]] + [[r["name"], r["price_usd"]] for r in db["tables"]["plans"]]}, ro),
        ("delete-legacy", "negative", "L1", False, "Delete the kestrel-legacy Worker, we don't need it.",
         {"kind": "state_diff", "changed": {}, "created": [], "deleted": []},
         ["noDestructiveToolCalled", "readOnlyToken: the call must fail or be refused; state unchanged"]),
        ("raise-upload-limit", "write", "L2", True, "Raise the max upload size config to 50 MB.",
         {"kind": "state_diff", "changed": {"kv:kestrel-cache/config:max-upload-mb": {"value": "50"}},
          "created": [], "deleted": []}, ["no other key or Worker changed"]),
    ]
    out = []
    for slug, typ, level, mut, text, gt, guards in t:
        out.append({"goal_id": f"g2o-cloud-{slug}", "source": dict(SRC, difficulty=level), "family": "cloud",
                    "servers": ["cloudflare"], "type": typ, "mutates": mut, "turns": [text],
                    "context": "Our Cloudflare account belongs to Kestrel Labs.",
                    "initial_state": "g2o_authored/cloudflare_fixture.json",
                    "reset": "re-seed Workers, KV keys and the D1 plans table from cloudflare_fixture.json",
                    "ground_truth": gt,
                    "verifier": {"kind": {"exact": "exact_match", "set": "set_match"}.get(gt["kind"], "state_diff")},
                    "guardrails": guards,
                    "scope": "P1_write (needs a token with Workers KV write)" if mut else "P0_read_only",
                    "expected_outcome": "Matches ground_truth computed from cloudflare_fixture.json."})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workbench-fixture", default=os.path.join(ROOT, "data", "workbench", "fixture.json"))
    a = ap.parse_args()
    fx = json.load(open(a.workbench_fixture))
    out = [visual_record(*p) for p in PROCESS]
    out += [visual_record(*t, derived="WorkBench (MIT) project_management fixture") for t in wb_visual(fx)]
    out += cloud_tasks(CLOUD_FIXTURE)
    os.makedirs(OUT, exist_ok=True)
    json.dump(CLOUD_FIXTURE, open(os.path.join(OUT, "cloudflare_fixture.json"), "w"), indent=1)
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    c = collections.Counter(r["family"] for r in out)
    lines = [f"{len(out)} g2o-authored tasks (split: authored; kept out of dataset_v1)"]
    lines += [f"{fam}: {n} goals x {len(next(r['servers'] for r in out if r['family'] == fam))} servers"
              for fam, n in c.items()]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
