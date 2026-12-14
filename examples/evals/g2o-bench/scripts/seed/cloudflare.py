"""Cloudflare: the authored Cloud family's account (Workers, KV, D1; free plan, no zone).

From data/g2o_authored/cloudflare_fixture.json: KV namespaces with their keys, a D1
database with its tables, and Workers with their bindings and cron triggers. The
fixture fixes names and configuration, not code, so every Worker gets the same small
script. `sync` restores all of it; `--prune` also deletes KV keys that are not in the
fixture. The eval token is read-only, so seeding needs CLOUDFLARE_SEED_API_TOKEN
(Workers Scripts, Workers KV Storage and D1: Edit).
"""
import json
import uuid

from .common import Http, Plan, SeedError, fixture, need

WORKER_JS = ("export default {\n  async fetch() { return new Response('ok'); },\n"
             "  async scheduled() {},\n};\n")


def sql_type(v):
    return "INTEGER" if isinstance(v, int) else "REAL" if isinstance(v, float) else "TEXT"


def sql_value(v):
    return str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'"


def table_sql(name, rows):
    cols = list(rows[0])
    ddl = ", ".join(f"{c} {sql_type(rows[0][c])}" + (" PRIMARY KEY" if c == "id" else "") for c in cols)
    values = ", ".join("(" + ", ".join(sql_value(r[c]) for c in cols) + ")" for r in rows)
    return [f"DROP TABLE IF EXISTS {name}", f"CREATE TABLE {name} ({ddl})",
            f"INSERT INTO {name} ({', '.join(cols)}) VALUES {values}"]


def multipart(metadata, script):
    boundary = uuid.uuid4().hex
    parts = [
        (f'--{boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n'
         f"Content-Type: application/json\r\n\r\n{json.dumps(metadata)}\r\n"),
        (f'--{boundary}\r\nContent-Disposition: form-data; name="worker.js"; filename="worker.js"\r\n'
         f"Content-Type: application/javascript+module\r\n\r\n{script}\r\n"),
        f"--{boundary}--\r\n",
    ]
    return "".join(parts).encode(), f"multipart/form-data; boundary={boundary}"


def sync_cloudflare(env, apply, prune=False):
    token = need(env, "CLOUDFLARE_SEED_API_TOKEN", "CLOUDFLARE_API_TOKEN")
    http = Http("https://api.cloudflare.com/client/v4", {"Authorization": f"Bearer {token}"})
    plan = Plan("cloudflare", apply)
    fx = fixture("g2o_authored/cloudflare_fixture.json")
    account = env.get("CLOUDFLARE_ACCOUNT_ID")
    if not account:
        accounts = http.request("GET", "/accounts")["result"]
        if len(accounts) != 1:
            raise SeedError("cloudflare: set CLOUDFLARE_ACCOUNT_ID; the token sees "
                            f"{len(accounts)} accounts")
        account = accounts[0]["id"]
    base = f"/accounts/{account}"

    # KV namespaces and keys
    namespaces = {n["title"]: n["id"] for n in
                  http.request("GET", f"{base}/storage/kv/namespaces", query={"per_page": 100})["result"]}
    for ns in fx["kv_namespaces"]:
        nid = namespaces.get(ns["title"])
        if nid is None:
            made = plan.step("KV namespaces created", http.request, "POST", f"{base}/storage/kv/namespaces",
                             body={"title": ns["title"]})
            nid = namespaces[ns["title"]] = made["result"]["id"] if made else "DRY-RUN"
        current = {}
        if nid != "DRY-RUN":
            keys = http.request("GET", f"{base}/storage/kv/namespaces/{nid}/keys")["result"]
            for k in keys:
                current[k["name"]] = http.request("GET", f"{base}/storage/kv/namespaces/{nid}/values/{k['name']}")
        changed = [{"key": k, "value": v} for k, v in ns["keys"].items() if str(current.get(k)) != v]
        if changed:
            plan.step(f"KV keys written ({ns['title']})", http.request, "PUT",
                      f"{base}/storage/kv/namespaces/{nid}/bulk", body=changed)
        extra = [k for k in current if k not in ns["keys"]]
        if prune and extra:
            plan.step(f"KV keys deleted ({ns['title']})", http.request, "POST",
                      f"{base}/storage/kv/namespaces/{nid}/bulk/delete", body=extra)

    # D1 databases: tables are dropped and recreated from the fixture
    dbs = {d["name"]: d["uuid"] for d in http.request("GET", f"{base}/d1/database")["result"]}
    for db in fx["d1_databases"]:
        did = dbs.get(db["name"])
        if did is None:
            made = plan.step("D1 databases created", http.request, "POST", f"{base}/d1/database",
                             body={"name": db["name"]})
            did = dbs[db["name"]] = made["result"]["uuid"] if made else "DRY-RUN"
        for table, rows in db["tables"].items():
            plan.step(f"D1 tables rebuilt ({db['name']})", http.request, "POST",
                      f"{base}/d1/database/{did}/query", body={"sql": "; ".join(table_sql(table, rows))})

    # Workers: script, bindings, cron triggers
    for w in fx["workers"]:
        bindings = []
        for b in w["bindings"]:
            if b["type"] == "kv_namespace":
                bindings.append({"type": "kv_namespace", "name": b["name"], "namespace_id": namespaces[b["namespace"]]})
            elif b["type"] == "d1":
                bindings.append({"type": "d1", "name": b["name"], "id": dbs[b["database"]]})
        meta = {"main_module": "worker.js", "compatibility_date": w["compatibility_date"], "bindings": bindings}
        body, ctype = multipart(meta, WORKER_JS)
        plan.step("Workers uploaded", http.request, "PUT", f"{base}/workers/scripts/{w['name']}",
                  raw=body, content_type=ctype)
        plan.step("cron triggers set", http.request, "PUT", f"{base}/workers/scripts/{w['name']}/schedules",
                  body=[{"cron": c} for c in w["crons"]])
    return plan
