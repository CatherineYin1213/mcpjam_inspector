"""Index MCPMark's PostgreSQL tasks as G2O databases tasks for Neon and Supabase.

    python3 build_mcpmark_postgres.py --mcpmark <path to a clone of eval-sys/mcpmark>

MCPMark (Apache-2.0, arXiv:2509.24002) runs 31 PostgreSQL tasks against a real
database and grades each with its own verify.py, which reads the final state
over a plain Postgres connection (POSTGRES_HOST/PORT/DATABASE/USERNAME/PASSWORD).
MCPMark's Supabase service reuses the same tasks (tasks/supabase is a symlink
to tasks/postgres) and only appends a one-line note on which tools to use, so
one goal runs on both Neon and Supabase, which are both hosted Postgres.

Nothing upstream is copied or changed: task text comes from description.md,
the verifier stays upstream, and we only record where everything lives.

Writes data/mcpmark_postgres/tasks.jsonl and data/mcpmark_postgres/summary.txt.
"""
import argparse, collections, glob, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "mcpmark_postgres")
SERVERS = ["neon", "supabase"]
BACKUP_URL = "https://storage.mcpmark.ai/postgres/{db}.backup"  # used by MCPMark's postgres_state_manager.py
SAMPLE_DBS = {"employees", "chinook", "dvdrental", "sports", "lego"}
# Appended by MCPMark's SupabaseTaskManager._format_task_instruction; a harness note, not task text.
SUPABASE_NOTE = "Note: Use Supabase MCP tools (PostgREST) to complete this task. The API connection is already configured."


def reset_for(state, has_prepare):
    if state in SAMPLE_DBS:
        steps = (f"Restore MCPMark's {state} backup ({BACKUP_URL.format(db=state)}) with pg_restore into a fresh database "
                 f"(MCPMark: CREATE DATABASE <task_db> WITH TEMPLATE {state}). Neon: keep a '{state}-baseline' branch and reset the "
                 f"eval branch from it before every task. Supabase: one project (or a dropped-and-restored postgres database) per category.")
    else:
        steps = "Start from an empty database."
    if has_prepare:
        steps += " Then run the task's prepare_environment.py with POSTGRES_* pointing at that database."
    return steps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mcpmark", required=True, help="clone of https://github.com/eval-sys/mcpmark")
    a = ap.parse_args()
    root = os.path.join(a.mcpmark, "tasks", "postgres")
    os.makedirs(OUT, exist_ok=True)
    out = []
    for meta_path in sorted(glob.glob(os.path.join(root, "*", "*", "*", "meta.json"))):
        d = os.path.dirname(meta_path)
        level, state, task = os.path.relpath(d, root).split(os.sep)
        meta = json.load(open(meta_path))
        md = meta.get("meta_data") or {}
        rel = os.path.relpath(d, a.mcpmark)
        prepare = os.path.exists(os.path.join(d, "prepare_environment.py"))
        extra = sorted(f for f in os.listdir(d) if f not in ("meta.json", "description.md", "verify.py"))
        out.append({
            "goal_id": f"mcpmark-postgres-{level}-{state}-{task}",
            "source": {"benchmark": "MCPMark", "license": "Apache-2.0", "service": "postgres", "level": level,
                       "initial_state": state, "task_id": task, "difficulty": meta.get("difficulty"),
                       "tags": meta.get("tags", []), "author": meta.get("author"), "repo_path": rel},
            "family": "databases",
            "servers": SERVERS,
            "type": "mutate",
            "mutates": True,
            "turns": [open(os.path.join(d, "description.md")).read().strip()],
            "context": "",
            "server_notes": {"supabase": SUPABASE_NOTE},
            "initial_state": {"type": md.get("stateType"), "database": state if state in SAMPLE_DBS else None,
                              "backup": BACKUP_URL.format(db=state) if state in SAMPLE_DBS else None,
                              "original": md.get("stateOriginalUrl"),
                              "prepare_environment": os.path.join(rel, "prepare_environment.py") if prepare else None,
                              "task_files": [os.path.join(rel, f) for f in extra]},
            "reset": reset_for(state, prepare),
            "verifier": {"kind": "external_script", "path": os.path.join(rel, "verify.py"),
                         "env": ["POSTGRES_HOST", "POSTGRES_PORT", "POSTGRES_DATABASE", "POSTGRES_USERNAME", "POSTGRES_PASSWORD"]},
            "expected_outcome": "The final database state passes MCPMark's verify.py for this task.",
        })
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    lv = collections.Counter(r["source"]["level"] for r in out)
    st = collections.Counter(r["source"]["initial_state"] for r in out)
    lines = [f"{len(out)} goals x {len(SERVERS)} servers ({', '.join(SERVERS)}) = {len(out) * len(SERVERS)} tasks"]
    lines += [f"{k}: {v}" for k, v in sorted(lv.items())]
    lines += ["initial states:"] + [f"  {k}: {v} goals" for k, v in sorted(st.items())]
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
