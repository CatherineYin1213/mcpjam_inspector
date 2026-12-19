"""Neon and Supabase: the WorkBench CRM table, and MCPMark's sample databases.

Both servers are plain Postgres, so both use psql / pg_restore over the project's
direct connection string (NEON_DATABASE_URL, SUPABASE_DATABASE_URL in eval.env).
The connection string is passed to psql through PG* environment variables, so it
never appears on a command line.

- `sync` (default): drops and recreates workbench_crm.customers with the 200 fixture
  rows. That is also the reset after a CRM goal.
- `--category <db>`: restores one MCPMark sample database (employees, chinook,
  dvdrental, sports, lego) with `pg_restore --clean`, as MCPMark does before each task
  in that category. Backups are cached in ~/.mcpjam/cache/mcpmark/.
"""
import os
import shutil
import subprocess
import urllib.parse
import urllib.request

from .common import MCPJAM, Plan, SeedError, fixture, need

URL_VARS = {"neon": "NEON_DATABASE_URL", "supabase": "SUPABASE_DATABASE_URL"}
CATEGORIES = ["employees", "chinook", "dvdrental", "sports", "lego"]
BACKUP_URL = "https://storage.mcpmark.ai/postgres/{}.backup"


def pg_env(url):
    """Splits a postgres:// URL into libpq environment variables."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("postgres", "postgresql"):
        raise SeedError("the database URL must start with postgres:// or postgresql://")
    env = dict(os.environ)
    env.update({
        "PGHOST": parts.hostname or "",
        "PGPORT": str(parts.port or 5432),
        "PGUSER": urllib.parse.unquote(parts.username or ""),
        "PGPASSWORD": urllib.parse.unquote(parts.password or ""),
        "PGDATABASE": (parts.path or "/postgres").lstrip("/") or "postgres",
    })
    query = dict(urllib.parse.parse_qsl(parts.query))
    env["PGSSLMODE"] = query.get("sslmode", "require")
    if "options" in query:
        env["PGOPTIONS"] = query["options"]
    return env


def quote(value):
    return "'" + str(value).replace("'", "''") + "'"


def crm_sql(fx):
    cols = fx["columns"]
    ddl = ",\n  ".join(f"{c} text" + (" primary key" if c == "customer_id" else "") for c in cols)
    rows = ",\n".join("(" + ", ".join(quote(r[c]) for c in cols) + ")" for r in fx["customers"])
    return (
        "begin;\n"
        "create schema if not exists workbench_crm;\n"
        "drop table if exists workbench_crm.customers;\n"
        f"create table workbench_crm.customers (\n  {ddl}\n);\n"
        f"insert into workbench_crm.customers ({', '.join(cols)}) values\n{rows};\n"
        "commit;\n"
        "select count(*) from workbench_crm.customers;\n"
    )


def tool(name):
    path = shutil.which(name)
    if not path:
        raise SeedError(f"{name} not found; install the Postgres client tools (brew install libpq, "
                        "then add $(brew --prefix libpq)/bin to PATH)")
    return path


def run(cmd, env, stdin=None):
    result = subprocess.run(cmd, input=stdin, env=env, capture_output=True, text=True, timeout=900)
    if result.returncode != 0:
        lines = [ln for ln in result.stderr.splitlines() if "ERROR" in ln or "FATAL" in ln]
        raise SeedError(f"{os.path.basename(cmd[0])} failed: {' | '.join(lines[:3]) or result.stderr[:300]}")
    return result.stdout


def backup_path(category):
    folder = os.path.join(MCPJAM, "cache", "mcpmark")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{category}.backup")
    if not os.path.exists(path):
        tmp = path + ".part"
        urllib.request.urlretrieve(BACKUP_URL.format(category), tmp)
        os.replace(tmp, path)
    return path


def sync(server, env, apply, category=None):
    url = need(env, URL_VARS[server])
    plan = Plan(server, apply)
    penv = pg_env(url)
    if category:
        if category not in CATEGORIES:
            raise SeedError(f"unknown MCPMark category {category}; one of {', '.join(CATEGORIES)}")
        plan.counts[f"restore of MCPMark '{category}'"] = 1
        if apply:
            run([tool("psql"), "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c",
                 "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;"], penv)
            cmd = [tool("pg_restore"), "--clean", "--if-exists", "--no-owner", "--no-privileges",
                   "-d", penv["PGDATABASE"], backup_path(category)]
            run(cmd, penv)
        return plan
    fx = fixture("workbench_crm_db/fixture.json")
    plan.counts[f"recreate workbench_crm.customers ({len(fx['customers'])} rows)"] = 1
    if apply:
        out = run([tool("psql"), "-X", "-q", "-t", "-v", "ON_ERROR_STOP=1"], penv, stdin=crm_sql(fx))
        count = int(out.strip().split()[-1])
        if count != len(fx["customers"]):
            raise SeedError(f"{server}: expected {len(fx['customers'])} rows, found {count}")
    return plan
