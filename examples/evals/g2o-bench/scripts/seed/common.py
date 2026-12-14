"""Shared helpers for the seed scripts: credentials, HTTP, fixtures, logging.

Credentials come from the same private files `npm run eval:setup` uses
(~/.mcpjam/eval.env and ~/.mcpjam/tokens/*.json) and are never printed.
Standard library only, so the scripts run with any Python 3.9+.
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.normpath(os.path.join(HERE, "..", "..", "data"))
MCPJAM = os.environ.get("MCPJAM_HOME", os.path.join(os.path.expanduser("~"), ".mcpjam"))
SEED_TAG = "g2o-seed"


class SeedError(Exception):
    """A step that cannot run; the message never contains a credential."""


def load_env():
    """Reads eval.env (KEY=VALUE lines) and lets real environment variables override it."""
    path = os.environ.get("MCPJAM_EVAL_ENV", os.path.join(MCPJAM, "eval.env"))
    values = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
        for raw in lines:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip().replace("export ", "", 1).strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            if value:
                values[key] = value
    values.update({k: v for k, v in os.environ.items() if v and k.isupper()})
    return values


def need(env, *names):
    """Returns the first set variable among `names`, or raises naming what is missing."""
    for name in names:
        if env.get(name):
            return env[name]
    raise SeedError(f"missing {' or '.join(names)} in ~/.mcpjam/eval.env")


def fixture(rel):
    with open(os.path.join(DATA, rel), encoding="utf-8") as f:
        return json.load(f)


class Http:
    """Small JSON/form HTTP client. Error messages include the status and the API's
    error text, never the request headers."""

    def __init__(self, base, headers, retries=4):
        self.base = base.rstrip("/")
        self.headers = headers
        self.retries = retries

    def request(self, method, path, body=None, form=None, query=None, raw=None, content_type=None,
                ok_missing=False):
        url = path if path.startswith("http") else self.base + path
        if query:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(query, doseq=True)
        headers = dict(self.headers)
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        elif form is not None:
            data = urllib.parse.urlencode(form).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        elif raw is not None:
            data = raw
            headers["Content-Type"] = content_type or "application/octet-stream"
        for attempt in range(self.retries + 1):
            req = urllib.request.Request(url, data=data, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    text = resp.read().decode() or "null"
                    return json.loads(text) if text.strip()[:1] in "{[n" else text
            except urllib.error.HTTPError as err:
                detail = err.read().decode(errors="replace")[:400]
                if err.code == 404 and ok_missing:
                    return None
                if err.code in (429, 500, 502, 503) and attempt < self.retries:
                    time.sleep(float(err.headers.get("Retry-After") or 2 ** attempt))
                    continue
                path_only = urllib.parse.urlsplit(url).path
                raise SeedError(f"{method} {path_only} -> HTTP {err.code}: {detail}") from None
            except urllib.error.URLError as err:
                if attempt < self.retries:
                    time.sleep(2 ** attempt)
                    continue
                raise SeedError(f"{method} {urllib.parse.urlsplit(url).netloc}: {err.reason}") from None
        raise SeedError("unreachable")


class Plan:
    """Collects the changes one server needs, then applies them (or only reports them)."""

    def __init__(self, server, apply):
        self.server = server
        self.apply = apply
        self.counts = {}

    def step(self, kind, fn=None, *args, **kwargs):
        self.counts[kind] = self.counts.get(kind, 0) + 1
        if self.apply and fn is not None:
            return fn(*args, **kwargs)
        return None

    def report(self):
        mode = "applied" if self.apply else "dry run, would apply"
        if not self.counts:
            return f"✓ {self.server}: already matches the fixture"
        parts = ", ".join(f"{n} {k}" for k, n in sorted(self.counts.items()))
        return f"{'✓' if self.apply else '·'} {self.server}: {mode}: {parts}"


def google_token(prefer_seed=False):
    """Returns a fresh access token from the shared Google sign-in (tokens/google.json),
    refreshing it in memory when it is about to expire."""
    # tokens/google-seed.json, when present, is a sign-in with gmail.modify only, the
    # one scope the shared eval sign-in lacks. Gmail asks for it; the rest use google.json.
    names = ("google-seed.json", "google.json") if prefer_seed else ("google.json",)
    paths = [os.path.join(MCPJAM, "tokens", n) for n in names]
    path = next((p for p in paths if os.path.exists(p)), paths[-1])
    if not os.path.exists(path):
        raise SeedError("no Google sign-in; run `npm run eval:setup -- --only google`")
    with open(path, encoding="utf-8") as f:
        record = json.load(f)
    expires = record.get("expires_at") or 0
    if record.get("access_token") and expires - time.time() * 1000 > 120_000:
        return record["access_token"], record.get("scope", "")
    if not record.get("refresh_token"):
        raise SeedError("Google token expired; run `npm run eval:setup -- --only google`")
    env = load_env()
    form = {"grant_type": "refresh_token", "refresh_token": record["refresh_token"],
            "client_id": record.get("client_id") or need(env, "GOOGLE_CLIENT_ID")}
    secret = record.get("client_secret") or env.get("GOOGLE_CLIENT_SECRET")
    if secret:
        form["client_secret"] = secret
    endpoint = record.get("token_endpoint") or "https://oauth2.googleapis.com/token"
    body = Http(endpoint, {}).request("POST", endpoint, form=form)
    return body["access_token"], body.get("scope") or record.get("scope", "")


def require_scope(granted, needed, server):
    have = set(granted.split())
    if not any(s in have for s in needed):
        raise SeedError(
            f"{server}: the Google sign-in lacks {needed[0].rsplit('/', 1)[-1]}; add it to GOOGLE.scopes "
            "in mcpjam-inspector/scripts/eval-setup.mjs (and the Google app's Data Access), then run "
            "`npm run eval:setup -- --only google`")
