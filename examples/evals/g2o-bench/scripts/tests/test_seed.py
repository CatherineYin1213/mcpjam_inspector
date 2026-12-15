"""Offline tests for scripts/seed: each adapter runs against an in-memory fake API.

    python3 -m unittest discover -s scripts/tests

Each test seeds an empty account, checks that a second sync changes nothing, makes the
kind of edit an agent would, and checks that sync (with --prune) restores the fixture.
"""
import json
import os
import re
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from seed import billing, cloudflare, common, google, postgres  # noqa: E402

ENV = {"STRIPE_AGENT_KEY": "rk_test_x", "PADDLE_SEED_API_KEY": "pdl_sdbx_x",
       "CLOUDFLARE_SEED_API_TOKEN": "cf", "CLOUDFLARE_ACCOUNT_ID": "acc"}


class FakeApi:
    """Routes Http.request calls to handler methods by (method, regex on path)."""

    def __init__(self):
        self.calls = []

    def request(self, http, method, path, body=None, form=None, query=None, raw=None,
                content_type=None, ok_missing=False):
        self.calls.append((method, path))
        for (m, pattern), fn in self.routes().items():
            match = re.fullmatch(pattern, path)
            if m == method and match:
                return fn(*match.groups(), body=body, form=form, query=query or {}, raw=raw)
        raise AssertionError(f"unrouted {method} {path}")

    def patch(self):
        api = self
        return mock.patch.object(common.Http, "request",
                                 lambda http, *a, **k: api.request(http, *a, **k))


def form_to_obj(form):
    obj = {"metadata": {}}
    for k, v in form.items():
        m = re.fullmatch(r"metadata\[(.+)\]", k)
        if m:
            obj["metadata"][m.group(1)] = v
        else:
            obj[k] = v
    return obj


class FakeStripe(FakeApi):
    def __init__(self):
        super().__init__()
        self.customers, self.products, self.n = {}, {}, 0

    def page(self, items):
        return {"data": list(items), "has_more": False}

    def routes(self):
        return {
            ("GET", r"/customers"): lambda **k: self.page(self.customers.values()),
            ("POST", r"/customers"): self.create,
            ("POST", r"/customers/(\w+)"): self.update,
            ("DELETE", r"/customers/(\w+)"): lambda cid, **k: self.customers.pop(cid),
            ("GET", r"/products"): lambda **k: self.page(self.products.values()),
            ("POST", r"/products"): self.create_product,
        }

    def create(self, form, **k):
        self.n += 1
        obj = form_to_obj(form)
        obj["id"] = f"cus_{self.n}"
        self.customers[obj["id"]] = obj
        return obj

    def update(self, cid, form, **k):
        new = form_to_obj(form)
        self.customers[cid]["metadata"].update(new.pop("metadata"))
        self.customers[cid].update(new)
        return self.customers[cid]

    def create_product(self, form, **k):
        obj = form_to_obj(form)
        obj.update(id=f"prod_{len(self.products)}", active=True)
        self.products[obj["id"]] = obj
        return obj


class FakePaddle(FakeApi):
    def __init__(self):
        super().__init__()
        self.customers, self.products = {}, {}

    def routes(self):
        return {
            ("GET", r"/customers"): self.list_customers,
            ("POST", r"/customers"): self.create,
            ("PATCH", r"/customers/(\w+)"): self.update,
            ("GET", r"/products"): lambda **k: {"data": list(self.products.values()), "meta": {}},
            ("POST", r"/products"): lambda body, **k: self.products.setdefault(
                body["name"], dict(body, status="active")),
        }

    def list_customers(self, query, **k):
        # Paddle hides archived customers unless explicitly requested.
        statuses = query.get("status", "active").split(",")
        return {"data": [c for c in self.customers.values() if c["status"] in statuses], "meta": {}}

    def create(self, body, **k):
        if any(c["email"] == body["email"] for c in self.customers.values()):
            raise common.SeedError("duplicate email")
        cid = f"ctm_{len(self.customers)}"
        self.customers[cid] = dict(body, id=cid, status="active")
        return {"data": self.customers[cid]}

    def update(self, cid, body, **k):
        self.customers[cid].update(body)
        return {"data": self.customers[cid]}


class FakeCalendar(FakeApi):
    def __init__(self):
        super().__init__()
        self.events, self.n = {}, 0

    def routes(self):
        return {
            ("GET", r"/users/me/calendarList/primary"): lambda **k: {"id": "qa@example.com"},
            ("GET", r"/calendars/primary/events"): self.list,
            ("POST", r"/calendars/primary/events"): self.create,
            ("PUT", r"/calendars/primary/events/(\w+)"): self.put,
            ("DELETE", r"/calendars/primary/events/(\w+)"): lambda eid, **k: self.events.pop(eid),
        }

    def list(self, query, **k):
        items = list(self.events.values())
        if "privateExtendedProperty" in query:
            items = [e for e in items if e.get("extendedProperties", {}).get("private", {}).get("seed")]
        if query.get("showDeleted") != "true":
            items = [e for e in items if e["status"] != "cancelled"]
        return {"items": json.loads(json.dumps(items))}

    def create(self, body, **k):
        self.n += 1
        self.events[f"e{self.n}"] = dict(body, id=f"e{self.n}")
        return self.events[f"e{self.n}"]

    def put(self, eid, body, **k):
        self.events[eid] = dict(body, id=eid)
        return self.events[eid]


class FakeGmail(FakeApi):
    def __init__(self):
        super().__init__()
        self.msgs, self.labels = {}, []

    def routes(self):
        return {
            ("GET", r"/users/me/profile"): lambda **k: {"emailAddress": "qa@example.com"},
            ("GET", r"/users/me/labels"): lambda **k: {"labels": self.labels},
            ("POST", r"/users/me/labels"): self.label,
            ("GET", r"/users/me/messages"): self.list,
            ("GET", r"/users/me/messages/(\w+)"): self.get,
            ("POST", r"/users/me/messages"): self.insert,
            ("POST", r"/users/me/messages/(\w+)/untrash"): lambda mid, **k: self.msgs[mid]["labelIds"].remove("TRASH"),
            ("POST", r"/users/me/messages/(\w+)/trash"): lambda mid, **k: self.msgs[mid]["labelIds"].append("TRASH"),
        }

    def label(self, body, **k):
        self.labels.append(dict(body, id="L1"))
        return self.labels[-1]

    def list(self, query, **k):
        q = query["q"]
        out = []
        for mid, m in self.msgs.items():
            labelled = "L1" in m["labelIds"]
            if q == "label:workbench" and labelled:
                out.append({"id": mid})
            if q == "label:workbench in:trash" and labelled and "TRASH" in m["labelIds"]:
                out.append({"id": mid})
            if q.startswith("-label:workbench") and not labelled and "TRASH" not in m["labelIds"]:
                out.append({"id": mid})
        return {"messages": out}

    def get(self, mid, **k):
        m = self.msgs[mid]
        return {"id": mid, "labelIds": list(m["labelIds"]),
                "payload": {"headers": [{"name": "X-WorkBench-ID", "value": m["wid"]}] if m["wid"] else []}}

    def insert(self, body, **k):
        import base64
        raw = base64.urlsafe_b64decode(body["raw"]).decode()
        wid = re.search(r"X-WorkBench-ID: (\d+)", raw)
        mid = f"m{len(self.msgs)}"
        self.msgs[mid] = {"labelIds": list(body["labelIds"]), "wid": wid.group(1) if wid else None, "raw": raw}
        return {"id": mid}


class FakeCloudflare(FakeApi):
    def __init__(self):
        super().__init__()
        self.ns, self.kv, self.dbs, self.sql, self.workers, self.crons = {}, {}, {}, [], {}, {}

    def routes(self):
        base = r"/accounts/acc"
        return {
            ("GET", base + r"/storage/kv/namespaces"): lambda **k: {"result": [
                {"title": t, "id": i} for t, i in self.ns.items()]},
            ("POST", base + r"/storage/kv/namespaces"): self.mk_ns,
            ("GET", base + r"/storage/kv/namespaces/(\w+)/keys"): lambda nid, **k: {"result": [
                {"name": n} for n in self.kv[nid]]},
            ("GET", base + r"/storage/kv/namespaces/(\w+)/values/(.+)"): lambda nid, key, **k: self.kv[nid][key],
            ("PUT", base + r"/storage/kv/namespaces/(\w+)/bulk"): lambda nid, body, **k: self.kv[nid].update(
                {i["key"]: i["value"] for i in body}),
            ("POST", base + r"/storage/kv/namespaces/(\w+)/bulk/delete"): lambda nid, body, **k: [
                self.kv[nid].pop(x) for x in body],
            ("GET", base + r"/d1/database"): lambda **k: {"result": [
                {"name": n, "uuid": u} for n, u in self.dbs.items()]},
            ("POST", base + r"/d1/database"): lambda body, **k: {"result": {
                "uuid": self.dbs.setdefault(body["name"], "db1")}},
            ("POST", base + r"/d1/database/(\w+)/query"): lambda did, body, **k: self.sql.append(body["sql"]),
            ("PUT", base + r"/workers/scripts/([\w-]+)"): lambda name, raw, **k: self.workers.__setitem__(name, raw),
            ("PUT", base + r"/workers/scripts/([\w-]+)/schedules"): lambda name, body, **k: self.crons.__setitem__(
                name, body),
        }

    def mk_ns(self, body, **k):
        nid = f"ns{len(self.ns)}"
        self.ns[body["title"]] = nid
        self.kv[nid] = {}
        return {"result": {"id": nid}}


class SeedTests(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(google, "google_token", lambda prefer_seed=False: ("tok", " ".join(
            google.G + s for s in ["spreadsheets", "calendar.events", "gmail.modify"])))
        p.start()
        self.addCleanup(p.stop)

    def test_sheets_accepts_omitted_trailing_blanks_but_detects_real_edits(self):
        fx = google.fixture("workbench_crm_db/fixture.json")
        cols = fx["columns"]
        values = [cols] + [[r[c] for c in cols] for r in fx["customers"]]
        for row in values[1:]:
            while row and row[-1] == "":
                row.pop()
        self.assertTrue(any(len(row) < len(cols) for row in values))

        def read(method, path, **kwargs):
            self.assertEqual(method, "GET")
            return {
                "/files": {"files": [{"id": "sheet"}]},
                "/spreadsheets/sheet": {"sheets": [{"properties": {"title": "customers"}}]},
                "/spreadsheets/sheet/values/customers": {"values": values},
            }[path]

        with mock.patch.object(google.Http, "request", side_effect=read):
            self.assertEqual(google.sync_sheets({}, apply=True).counts, {})
            values[1].append("unexpected")
            self.assertTrue(google.sync_sheets({}, apply=False).counts)
            values[1].pop()
            values[1][0] = "wrong"
            self.assertTrue(google.sync_sheets({}, apply=False).counts)

    def test_sheets_dry_run_does_not_read_a_missing_tab(self):
        with mock.patch.object(google.Http, "request", side_effect=[
            {"files": [{"id": "sheet"}]}, {"sheets": []},
        ]) as request:
            plan = google.sync_sheets({}, apply=False)
            self.assertIn("tab created", plan.counts)
            self.assertEqual(request.call_count, 2)

    def test_stripe_seed_is_idempotent_and_reset_restores(self):
        api = FakeStripe()
        with api.patch():
            first = billing.sync_stripe(ENV, apply=True)
            self.assertEqual(first.counts, {"customers created": 200, "products created": 5})
            self.assertEqual(billing.sync_stripe(ENV, apply=True).counts, {})
            cust = next(iter(api.customers.values()))
            cust["metadata"]["crm_status"] = "Won"                        # agent edit
            api.create({"name": "New lead", "email": "new@x.example"})     # agent add
            api.customers.pop("cus_2")                                     # agent delete
            reset = billing.sync_stripe(ENV, apply=True, prune=True)
            self.assertEqual(reset.counts, {"customers rewritten": 1, "customers created": 1,
                                            "untagged customers deleted": 1})
            self.assertEqual(billing.sync_stripe(ENV, apply=True, prune=True).counts, {})
        self.assertTrue(all(c["email"].count(".") >= 1 and c["email"].split("@")[1].count(".")
                            for c in api.customers.values()))

    def test_stripe_refuses_live_keys(self):
        with self.assertRaises(common.SeedError):
            billing.sync_stripe({"STRIPE_AGENT_KEY": "sk_live_x"}, apply=False)

    def test_paddle_archives_instead_of_deleting(self):
        api = FakePaddle()
        with api.patch():
            self.assertEqual(billing.sync_paddle(ENV, apply=True).counts,
                             {"customers created": 200, "products created": 5})
            self.assertEqual(billing.sync_paddle(ENV, apply=True).counts, {})
            api.create({"name": "New", "email": "new@x.example", "custom_data": {}})
            first = next(iter(api.customers.values()))
            first["status"] = "archived"                                   # agent "delete"
            self.assertEqual(billing.sync_paddle(ENV, apply=False).counts, {"customers rewritten": 1})
            self.assertEqual(first["status"], "archived")
            reset = billing.sync_paddle(ENV, apply=True, prune=True)
            self.assertEqual(first["status"], "active")
            self.assertEqual(reset.counts, {"customers rewritten": 1, "untagged customers archived": 1})
            self.assertEqual(billing.sync_paddle(ENV, apply=True, prune=True).counts, {})

    def test_calendar_restores_moved_cancelled_and_extra_events(self):
        api = FakeCalendar()
        with api.patch():
            self.assertEqual(google.sync_calendar({}, apply=True).counts, {"events created": 300})
            self.assertEqual(google.sync_calendar({}, apply=True).counts, {})
            e1, e2 = api.events["e1"], api.events["e2"]
            e1["start"] = {"dateTime": "2023-08-01T10:00:00Z"}             # agent moved it
            e2["status"] = "cancelled"                                     # agent deleted it
            api.create({"summary": "agent", "status": "confirmed", "start": e1["start"], "end": e1["end"]})
            reset = google.sync_calendar({}, apply=True, prune=True)
            self.assertEqual(reset.counts, {"events restored": 2, "untagged events deleted": 1})
            self.assertEqual(google.sync_calendar({}, apply=True, prune=True).counts, {})
            attendee = api.events["e3"]["attendees"][0]["email"]
            self.assertRegex(attendee, r"^qa\+[a-z]+\.[a-z]+@example\.com$")

    def test_gmail_inserts_untrashes_and_trashes_agent_mail(self):
        api = FakeGmail()
        with api.patch():
            first = google.sync_gmail({}, apply=True)
            self.assertEqual(first.counts, {"label created": 1, "messages inserted": 500})
            self.assertEqual(google.sync_gmail({}, apply=True).counts, {})
            api.msgs["m0"]["labelIds"].append("TRASH")                     # agent deleted
            api.msgs["sent"] = {"labelIds": ["SENT"], "wid": None, "raw": ""}  # agent sent
            reset = google.sync_gmail({}, apply=True, prune=True)
            self.assertEqual(reset.counts, {"messages restored from trash": 1,
                                            "unlabelled messages trashed": 1})
            del api.msgs["m2"]                                              # gone for good
            self.assertEqual(google.sync_gmail({}, apply=True).counts, {"messages inserted": 1})
            self.assertIn("From: qa+", api.msgs["m1"]["raw"])
            self.assertIn("Date: ", api.msgs["m1"]["raw"])

    def test_gmail_needs_modify_scope(self):
        with mock.patch.object(google, "google_token",
                               lambda prefer_seed=False: ("tok", google.G + "gmail.readonly")):
            with self.assertRaisesRegex(common.SeedError, "gmail.modify"):
                google.sync_gmail({}, apply=False)

    def test_cloudflare_builds_account_and_prunes_keys(self):
        api = FakeCloudflare()
        with api.patch():
            cloudflare.sync_cloudflare(ENV, apply=True)
            self.assertEqual(set(api.ns), {"kestrel-cache", "kestrel-images-meta", "kestrel-unused"})
            self.assertEqual(len(api.workers), 5)
            self.assertEqual(api.crons["kestrel-api"], [{"cron": "0 * * * *"}])
            self.assertIn(b'"namespace_id": "ns0"', api.workers["kestrel-api"])
            self.assertIn("INSERT INTO plans", api.sql[-1])
            cache = api.kv[api.ns["kestrel-cache"]]
            cache["feature:dark-mode"] = "off"
            cache["agent-key"] = "x"
            again = cloudflare.sync_cloudflare(ENV, apply=True, prune=True)
            self.assertEqual(again.counts["KV keys written (kestrel-cache)"], 1)
            self.assertEqual(again.counts["KV keys deleted (kestrel-cache)"], 1)
            self.assertEqual(cache["feature:dark-mode"], "on")
            self.assertNotIn("agent-key", cache)

    def test_crm_sql_and_pg_env(self):
        fx = common.fixture("workbench_crm_db/fixture.json")
        sql = postgres.crm_sql(fx)
        self.assertEqual(sql.count("\n("), len(fx["customers"]))
        self.assertIn("customer_id text primary key", sql)
        env = postgres.pg_env("postgresql://u%40x:p%3Aw@h.neon.tech/neondb?sslmode=require")
        self.assertEqual((env["PGUSER"], env["PGPASSWORD"], env["PGDATABASE"]), ("u@x", "p:w", "neondb"))

    def test_load_env_reads_file_and_skips_empty(self):
        import tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False) as f:
            f.write("# c\nA=1\nexport B='two'\nEMPTY=\n")
        with mock.patch.dict(os.environ, {"MCPJAM_EVAL_ENV": f.name}, clear=True):
            self.assertEqual(common.load_env(), {"A": "1", "B": "two", "MCPJAM_EVAL_ENV": f.name})
        os.unlink(f.name)

    def test_check_names_what_a_reset_still_needs(self):
        import seed_env
        with mock.patch.object(seed_env.shutil, "which", return_value=None), \
                mock.patch.object(seed_env.os.path, "exists", return_value=False):
            self.assertEqual(seed_env.missing("stripe", ENV), [])
            self.assertEqual(seed_env.missing("neon", {}),
                             ["NEON_DATABASE_URL in ~/.mcpjam/eval.env", "the psql client tool"])
            self.assertEqual(seed_env.missing("gmail", {}),
                             ["a Google sign-in (npm run eval:setup -- --only google)"])


if __name__ == "__main__":
    unittest.main()
