"""Stripe and Paddle sandboxes: the 200 WorkBench CRM customers and 5 products.

The mapping is data/workbench_crm/fixture.json's `server_mapping`: CRM fields live
in Stripe `metadata` / Paddle `custom_data`, matched on `workbench_id`. `sync`
creates missing customers and rewrites changed ones; `--prune` deletes (Stripe) or
archives (Paddle) customers without a workbench_id, which is what an agent's
"add a customer" leaves behind. Live keys are refused.
"""
from .common import Http, Plan, SeedError, fixture, need

META_KEYS = ["workbench_id", "crm_status", "product_interest", "owner", "owner_email",
             "last_contact_date", "follow_up_by", "notes", "crm_email"]


def native_email(addr):
    """WorkBench emails have no TLD (taylor.jackson@nanolabs); both APIs reject them."""
    local, _, domain = addr.partition("@")
    domain = domain or "example"
    return f"{local}@{domain}.example" if "." not in domain else addr


def wanted(c, owners):
    meta = {
        "workbench_id": c["customer_id"], "crm_status": c["status"],
        "product_interest": c["product_interest"],
        "owner": owners.get(c["assigned_to_email"], ""), "owner_email": c["assigned_to_email"],
        "last_contact_date": c["last_contact_date"], "follow_up_by": c["follow_up_by"],
        "notes": c["notes"], "crm_email": c["customer_email"],
    }
    return {"name": c["customer_name"], "email": native_email(c["customer_email"]),
            "phone": c["customer_phone"], "meta": meta}


def load():
    fx = fixture("workbench_crm/fixture.json")
    owners = {p["email"]: p["first_name"] for p in fx["people"]}
    return [wanted(c, owners) for c in fx["customers"]], fx["products"]


# ---------- Stripe ----------

def stripe_form(w, create=False):
    form = {"name": w["name"], "email": w["email"], "phone": w["phone"]}
    if create and not w["phone"]:
        del form["phone"]  # "" clears a phone on update; on create just leave it out
    for k in META_KEYS:
        form[f"metadata[{k}]"] = w["meta"][k]
    return form


def stripe_list(http, path):
    items, after = [], None
    while True:
        q = {"limit": 100}
        if after:
            q["starting_after"] = after
        page = http.request("GET", path, query=q)
        items += page["data"]
        if not page.get("has_more"):
            return items
        after = page["data"][-1]["id"]


def stripe_same(have, w):
    meta = have.get("metadata") or {}
    return (have.get("name") == w["name"] and (have.get("email") or "") == w["email"]
            and (have.get("phone") or "") == w["phone"]
            and all((meta.get(k) or "") == w["meta"][k] for k in META_KEYS))


def sync_stripe(env, apply, prune=False):
    key = need(env, "STRIPE_SEED_KEY", "STRIPE_AGENT_KEY")
    if "_live_" in key:
        raise SeedError("stripe: refusing a live key; use a sandbox key")
    http = Http("https://api.stripe.com/v1", {"Authorization": f"Bearer {key}"})
    plan = Plan("stripe", apply)
    customers, products = load()
    have = stripe_list(http, "/customers")
    by_id = {c["metadata"].get("workbench_id"): c for c in have if (c.get("metadata") or {}).get("workbench_id")}
    for w in customers:
        cur = by_id.get(w["meta"]["workbench_id"])
        if cur is None:
            plan.step("customers created", http.request, "POST", "/customers", form=stripe_form(w, create=True))
        elif not stripe_same(cur, w):
            plan.step("customers rewritten", http.request, "POST", f"/customers/{cur['id']}", form=stripe_form(w))
    names = {p["name"] for p in stripe_list(http, "/products") if p.get("active")}
    for p in products:
        if p["name"] not in names:
            form = {"name": p["name"], **{f"metadata[{k}]": v for k, v in p["metadata"].items()}}
            plan.step("products created", http.request, "POST", "/products", form=form)
    if prune:
        for c in have:
            if not (c.get("metadata") or {}).get("workbench_id"):
                plan.step("untagged customers deleted", http.request, "DELETE", f"/customers/{c['id']}")
    return plan


# ---------- Paddle ----------

def paddle_body(w):
    data = dict(w["meta"], phone=w["phone"])
    return {"name": w["name"], "email": w["email"], "custom_data": data}


def paddle_list(http, path, **filters):
    items, url = [], path
    while url:
        page = http.request("GET", url, query={"per_page": 200, **filters} if url == path else None)
        items += page["data"]
        pag = page.get("meta", {}).get("pagination", {})
        url = pag.get("next") if pag.get("has_more") else None
    return items


def paddle_same(have, w):
    data = have.get("custom_data") or {}
    return (have.get("status") == "active" and have.get("name") == w["name"]
            and have.get("email") == w["email"]
            and all((data.get(k) or "") == w["meta"][k] for k in META_KEYS)
            and (data.get("phone") or "") == w["phone"])


def sync_paddle(env, apply, prune=False):
    key = need(env, "PADDLE_SEED_API_KEY", "PADDLE_SANDBOX_API_KEY")
    if not key.startswith("pdl_sdbx_"):
        raise SeedError("paddle: the key must be a sandbox key (pdl_sdbx_...)")
    http = Http("https://sandbox-api.paddle.com", {"Authorization": f"Bearer {key}"})
    plan = Plan("paddle", apply)
    customers, products = load()
    # Archived customers keep their email. Reactivate them instead of trying to recreate them.
    have = paddle_list(http, "/customers", status="active,archived")
    by_id = {(c.get("custom_data") or {}).get("workbench_id"): c for c in have}
    by_email = {c.get("email"): c for c in have}
    for w in customers:
        # Paddle emails are unique, so a customer whose tag was edited away is matched by email.
        cur = by_id.get(w["meta"]["workbench_id"]) or by_email.get(w["email"])
        if cur is None:
            plan.step("customers created", http.request, "POST", "/customers", body=paddle_body(w))
        elif not paddle_same(cur, w):
            body = dict(paddle_body(w), status="active")
            plan.step("customers rewritten", http.request, "PATCH", f"/customers/{cur['id']}", body=body)
    names = {p["name"] for p in paddle_list(http, "/products") if p.get("status") == "active"}
    for p in products:
        if p["name"] not in names:
            body = {"name": p["name"], "tax_category": "standard", "custom_data": p["metadata"]}
            plan.step("products created", http.request, "POST", "/products", body=body)
    if prune:
        seeded = {w["email"] for w in customers}
        for c in have:
            tagged = (c.get("custom_data") or {}).get("workbench_id")
            if not tagged and c.get("email") not in seeded and c.get("status") == "active":
                plan.step("untagged customers archived", http.request, "PATCH", f"/customers/{c['id']}",
                          body={"status": "archived"})
    return plan
