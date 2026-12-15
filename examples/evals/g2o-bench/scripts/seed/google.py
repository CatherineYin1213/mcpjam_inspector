"""Google Sheets, Google Calendar and Gmail, through the shared Google sign-in.

Each `sync` makes the test account match the fixture, so the same command seeds the
account once and resets it after every goal:

- Sheets: spreadsheet "WorkBench CRM", tab "customers", rewritten from the fixture.
- Calendar: one event per fixture row on the primary calendar, tagged with the private
  extended property workbench_id. Changed events are patched back, cancelled ones
  restored, missing ones created. `--prune` also deletes untagged events in the
  fixture's date window (events an agent created).
- Gmail: one message per fixture row, inserted (no mail is sent) with label
  "workbench" and header X-WorkBench-ID. Trashed seeded messages are restored and
  missing ones re-inserted. `--prune` also trashes unlabelled sent mail and drafts
  (mail an agent wrote); received mail is left alone. Fictional @atlas.com addresses become plus addresses of the test account,
  as data/workbench_comm/fixture.json maps them.
"""
import base64
import datetime as dt
from concurrent.futures import ThreadPoolExecutor
import email.utils
from email.message import EmailMessage

from .common import SEED_TAG, Http, Plan, SeedError, fixture, google_token, require_scope

G = "https://www.googleapis.com/auth/"
SHEET_TITLE, SHEET_TAB = "WorkBench CRM", "customers"
PRUNE_LIMIT = 50  # one goal sends at most a few messages; more means a real mailbox
CAL_WINDOW = ("2023-01-01T00:00:00Z", "2025-01-01T00:00:00Z")


def client(base, prefer_seed=False):
    token, scope = google_token(prefer_seed)
    return Http(base, {"Authorization": f"Bearer {token}"}), scope


# ---------- Sheets ----------

def sync_sheets(env, apply, prune=False):
    plan = Plan("gsheets", apply)
    sheets, scope = client("https://sheets.googleapis.com/v4")
    require_scope(scope, [G + "spreadsheets"], "gsheets")
    drive = Http("https://www.googleapis.com/drive/v3", sheets.headers)
    q = (f"name = '{SHEET_TITLE}' and mimeType = 'application/vnd.google-apps.spreadsheet' "
         "and trashed = false")
    found = drive.request("GET", "/files", query={"q": q, "fields": "files(id,name)"})["files"]
    fx = fixture("workbench_crm_db/fixture.json")
    cols = fx["columns"]
    values = [cols] + [[r[c] for c in cols] for r in fx["customers"]]
    if found:
        sid = found[0]["id"]
        meta = sheets.request("GET", f"/spreadsheets/{sid}", query={"fields": "sheets.properties.title"})
        tabs = [s["properties"]["title"] for s in meta["sheets"]]
        if SHEET_TAB not in tabs:
            plan.step("tab created", sheets.request, "POST", f"/spreadsheets/{sid}:batchUpdate",
                      body={"requests": [{"addSheet": {"properties": {"title": SHEET_TAB}}}]})
        else:
            current = sheets.request("GET", f"/spreadsheets/{sid}/values/{SHEET_TAB}",
                                     query={"valueRenderOption": "UNFORMATTED_VALUE"}).get("values", [])
            # Sheets omits empty cells at the end of a row. Keep extra columns visible.
            padded = [[str(c) for c in row] + [""] * (len(cols) - len(row)) for row in current]
            if padded == values:
                return plan
    else:
        body = {"properties": {"title": SHEET_TITLE}, "sheets": [{"properties": {"title": SHEET_TAB}}]}
        created = plan.step("spreadsheet created", sheets.request, "POST", "/spreadsheets", body=body)
        sid = created["spreadsheetId"] if created else "DRY-RUN"
    plan.step(f"tab rewritten ({len(values) - 1} rows)", None)
    if apply:
        sheets.request("POST", f"/spreadsheets/{sid}/values/{SHEET_TAB}:clear", body={})
        # RAW keeps ids such as 00000189 as text instead of numbers.
        sheets.request("PUT", f"/spreadsheets/{sid}/values/{SHEET_TAB}!A1",
                       query={"valueInputOption": "RAW"}, body={"values": values})
    return plan


# ---------- address mapping shared by Gmail and Calendar ----------

def mapper(account_email):
    local, domain = account_email.split("@", 1)

    def to_test(addr):
        return f"{local}+{addr.split('@', 1)[0]}@{domain}" if addr.endswith("@atlas.com") else addr
    return to_test


def account_email(http, calendar=False):
    if calendar:  # the primary calendar's id is the account's address (calendarlist scope)
        return http.request("GET", "/users/me/calendarList/primary")["id"]
    return http.request("GET", "/users/me/profile")["emailAddress"]


def utc(ts):
    return dt.datetime.strptime(ts, "%Y-%m-%d %H:%M:%S").replace(tzinfo=dt.timezone.utc)


# ---------- Calendar ----------

def event_body(ev, to_test):
    start = utc(ev["event_start"])
    end = start + dt.timedelta(minutes=int(ev["duration"]))
    return {
        "summary": ev["event_name"],
        "description": f"WorkBench ID: {ev['event_id']}",
        "start": {"dateTime": start.isoformat().replace("+00:00", "Z"), "timeZone": "UTC"},
        "end": {"dateTime": end.isoformat().replace("+00:00", "Z"), "timeZone": "UTC"},
        "attendees": [{"email": to_test(ev["participant_email"])}],
        "extendedProperties": {"private": {"workbench_id": ev["event_id"], "seed": SEED_TAG}},
        "status": "confirmed",
    }


def same_event(have, want):
    def t(x):
        return dt.datetime.fromisoformat(x["dateTime"].replace("Z", "+00:00"))
    return (have.get("status") == "confirmed" and have.get("summary") == want["summary"]
            and t(have["start"]) == t(want["start"]) and t(have["end"]) == t(want["end"])
            and [a.get("email", "").lower() for a in have.get("attendees", [])]
            == [a["email"].lower() for a in want["attendees"]])


def list_events(cal, **query):
    items, token = [], None
    while True:
        q = dict(query, maxResults=2500, singleEvents="true")
        if token:
            q["pageToken"] = token
        page = cal.request("GET", "/calendars/primary/events", query=q)
        items += page.get("items", [])
        token = page.get("nextPageToken")
        if not token:
            return items


def sync_calendar(env, apply, prune=False):
    plan = Plan("gcalendar", apply)
    cal, scope = client("https://www.googleapis.com/calendar/v3")
    require_scope(scope, [G + "calendar.events", G + "calendar"], "gcalendar")
    to_test = mapper(account_email(cal, calendar=True))
    seeded = list_events(cal, privateExtendedProperty=f"seed={SEED_TAG}", showDeleted="true")
    by_id = {e["extendedProperties"]["private"]["workbench_id"]: e for e in seeded}
    for ev in fixture("workbench_comm/fixture.json")["events"]:
        want = event_body(ev, to_test)
        have = by_id.get(ev["event_id"])
        if have is None:
            plan.step("events created", cal.request, "POST", "/calendars/primary/events",
                      query={"sendUpdates": "none"}, body=want)
        elif not same_event(have, want):
            plan.step("events restored", cal.request, "PUT", f"/calendars/primary/events/{have['id']}",
                      query={"sendUpdates": "none"}, body=want)
    if prune:
        extra = [e for e in list_events(cal, timeMin=CAL_WINDOW[0], timeMax=CAL_WINDOW[1])
                 if e.get("extendedProperties", {}).get("private", {}).get("seed") != SEED_TAG]
        if len(extra) > PRUNE_LIMIT:
            raise SeedError(f"gcalendar: {len(extra)} untagged events in 2023-2024; refusing to delete "
                            f"more than {PRUNE_LIMIT}. Is this the dedicated test account?")
        for e in extra:
            plan.step("untagged events deleted", cal.request, "DELETE",
                      f"/calendars/primary/events/{e['id']}", query={"sendUpdates": "none"})
    return plan


# ---------- Gmail ----------

def raw_message(em, account, to_test):
    msg = EmailMessage()
    sender = to_test(em["sender/recipient"])
    if em["inbox/outbox"] == "inbox":
        msg["From"], msg["To"] = sender, account
    else:
        msg["From"], msg["To"] = account, sender
    msg["Subject"] = em["subject"]
    msg["Date"] = email.utils.format_datetime(utc(em["sent_datetime"]))
    msg["X-WorkBench-ID"] = em["email_id"]
    msg.set_content(em["body"])
    return base64.urlsafe_b64encode(msg.as_bytes()).decode()


def list_ids(gm, q):
    ids, token = [], None
    while True:
        query = {"q": q, "maxResults": 500, "includeSpamTrash": "true"}
        if token:
            query["pageToken"] = token
        page = gm.request("GET", "/users/me/messages", query=query)
        ids += [m["id"] for m in page.get("messages", [])]
        token = page.get("nextPageToken")
        if not token:
            return ids


def sync_gmail(env, apply, prune=False):
    plan = Plan("gmail", apply)
    gm, scope = client("https://gmail.googleapis.com/gmail/v1", prefer_seed=True)
    require_scope(scope, [G + "gmail.modify", "https://mail.google.com/"], "gmail")
    account = account_email(gm)
    to_test = mapper(account)
    labels = gm.request("GET", "/users/me/labels")["labels"]
    label = next((l for l in labels if l["name"] == "workbench"), None)
    if label is None:
        label = plan.step("label created", gm.request, "POST", "/users/me/labels",
                          body={"name": "workbench", "labelListVisibility": "labelHide"}) or {"id": "DRY"}
    emails = fixture("workbench_comm/fixture.json")["emails"]
    seeded = list_ids(gm, "label:workbench")
    if len(seeded) >= len(emails):
        # Every seeded message still exists (an agent can trash mail, not delete it),
        # so only the trashed ones need work; this skips reading 500 messages each reset.
        trashed = list_ids(gm, "label:workbench in:trash")
        for mid in trashed:
            plan.step("messages restored from trash", gm.request, "POST", f"/users/me/messages/{mid}/untrash")
        emails, seeded = [], []
    present = {}
    metas = ThreadPoolExecutor(max_workers=8).map(
        lambda mid: gm.request("GET", f"/users/me/messages/{mid}",
                               query={"format": "metadata", "metadataHeaders": "X-WorkBench-ID"}),
        seeded)
    for meta in metas:
        headers = {h["name"].lower(): h["value"] for h in meta.get("payload", {}).get("headers", [])}
        wid = headers.get("x-workbench-id")
        if wid:
            present[wid] = meta
    for em in emails:
        meta = present.get(em["email_id"])
        if meta is None:
            box = "INBOX" if em["inbox/outbox"] == "inbox" else "SENT"
            plan.step("messages inserted", gm.request, "POST", "/users/me/messages",
                      query={"internalDateSource": "dateHeader"},
                      body={"raw": raw_message(em, account, to_test), "labelIds": [box, label["id"]]})
        elif "TRASH" in meta.get("labelIds", []):
            plan.step("messages restored from trash", gm.request, "POST",
                      f"/users/me/messages/{meta['id']}/untrash")
    if prune:
        # Only mail the account itself sent or drafted: the mailbox also receives real
        # mail (sign-in alerts, service notices) that a reset must not touch.
        extra = list_ids(gm, "-label:workbench -in:trash (in:sent OR in:drafts)")
        if len(extra) > PRUNE_LIMIT:
            raise SeedError(f"gmail: {len(extra)} unlabelled messages; refusing to trash more than "
                            f"{PRUNE_LIMIT}. Is this the dedicated test mailbox?")
        for mid in extra:
            plan.step("unlabelled messages trashed", gm.request, "POST", f"/users/me/messages/{mid}/trash")
    return plan
