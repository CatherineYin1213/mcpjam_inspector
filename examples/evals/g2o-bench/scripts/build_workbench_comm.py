"""Port WorkBench's email and calendar splits to G2O tasks (Communication family).

    python3 build_workbench_comm.py --workbench <path to a clone of olly-styles/WorkBench>

Reads WorkBench's 500-row mailbox and 300-row calendar (MIT, Styles et al.
2024, arXiv:2405.00823) and three task files from the top-level (v2,
2026-corrected) data/processed/tasks_and_outcomes/:

  email_tasks_and_outcomes.csv          90 tasks, 9 templates
  calendar_tasks_and_outcomes.csv      110 tasks, 11 templates
  multi_domain_tasks_and_outcomes.csv   the 50 tasks whose domains are
                                        exactly {email, calendar}, 5 templates

and writes:

  data/workbench_comm/fixture.json   initial state: emails + calendar events
  data/workbench_comm/tasks.jsonl    250 tasks with the expected end state
  data/workbench_comm/summary.txt    template counts

Ground truth is computed the same way as build_workbench.py: WorkBench's
reference function calls are replayed on the initial tables, and the
difference is stored as a state diff per table. Task text is unchanged.

Servers: email -> Gmail, calendar -> Google Calendar, cross tasks -> both.
Slack is not used: WorkBench email tasks depend on subjects, forwarding and
deleting received messages, none of which exist for Slack DMs without
changing the task (see README section).
"""
import argparse, ast, csv, json, os, re, collections

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "workbench_comm")
TODAY = "2023-11-30"  # WorkBench HARDCODED_CURRENT_TIME = 2023-11-30T00:00:00 (a Thursday)
DATE_CONTEXT = f"Today is Thursday, {TODAY}."

SERVERS = {"email": ["gmail"], "calendar": ["gcalendar"], "email+calendar": ["gmail", "gcalendar"]}

SERVER_MAPPING = {
    "address": ("every fictional <first>.<last>@atlas.com address is rewritten to a plus address of the test "
                "account (<test>+<first>.<last>@<test domain>) when seeding, so nothing is sent outside the test "
                "mailbox; the verifier maps it back"),
    "email.inbox": "Gmail messages.insert with labelIds [INBOX], From = mapped sender, Date = sent_datetime",
    "email.outbox": "Gmail messages.insert with labelIds [SENT], From = test account, To = mapped recipient",
    "email.subject/body": "Subject header / text/plain body, unchanged",
    "email.email_id": "header 'X-WorkBench-ID: <id>' on every seeded message",
    "email.delete": "message in TRASH (or gone) counts as deleted",
    "email.send/forward/reply": ("new SENT message to the mapped recipient; subject compared after stripping one "
                                 "'FW:'/'Fwd:'/'Re:' prefix, body after whitespace normalisation"),
    "calendar.event_name": "event summary",
    "calendar.participant_email": "single attendee (mapped address); seeded with sendUpdates=none",
    "calendar.event_start": "start.dateTime in the calendar's time zone (set the test calendar to UTC)",
    "calendar.duration": "end - start, in minutes",
    "calendar.event_id": "extendedProperties.private.workbench_id + description line 'WorkBench ID: <id>'",
    "calendar.delete": "event status cancelled (or gone) counts as deleted",
}

CALL = re.compile(r"(email|calendar)\.(\w+)\.func\((.*)\)$", re.S)
TABLE = {"email": "emails", "calendar": "events"}
ID = {"emails": "email_id", "events": "event_id"}


def parse_call(s):
    m = CALL.match(s.strip())
    if not m:
        raise ValueError(f"unparsed call: {s[:120]}")
    dom, fn, args = m.groups()
    tree = ast.parse(f"f({args})", mode="eval")
    if tree.body.args:
        raise ValueError(f"positional args: {s[:120]}")
    return dom, fn, {kw.arg: ast.literal_eval(kw.value) for kw in tree.body.keywords}


def next_id(table):
    return str(max(int(k) for k in table) + 1).zfill(8)


def send(emails, recipient, subject, body):
    i = next_id(emails)
    emails[i] = {"email_id": i, "inbox/outbox": "outbox", "sender/recipient": recipient.strip().lower(),
                 "subject": subject, "sent_datetime": f"{TODAY} 00:00:00", "body": body}


def apply(state, dom, fn, kw):
    emails, events = state["emails"], state["events"]
    if dom == "email":
        if fn == "send_email":
            send(emails, kw["recipient"], kw["subject"], kw["body"])
        elif fn == "delete_email":
            emails.pop(kw["email_id"])
        elif fn == "forward_email":
            e = emails[kw["email_id"]]
            send(emails, kw["recipient"], f"FW: {e['subject']}", e["body"])
        elif fn == "reply_email":
            e = emails[kw["email_id"]]
            send(emails, e["sender/recipient"], e["subject"], kw["body"])
        else:
            raise ValueError(fn)
    else:
        if fn == "create_event":
            i = next_id(events)
            events[i] = {"event_id": i, "event_name": kw["event_name"],
                         "participant_email": kw["participant_email"].strip().lower(),
                         "event_start": kw["event_start"], "duration": str(kw["duration"])}
        elif fn == "delete_event":
            events.pop(kw["event_id"])
        elif fn == "update_event":
            events[kw["event_id"]][kw["field"]] = str(kw["new_value"])
        else:
            raise ValueError(fn)


def diff(init, state):
    out = {}
    for t in ("emails", "events"):
        a, b = init[t], state[t]
        changed = {k: {f: b[k][f] for f in b[k] if a[k].get(f) != b[k][f]} for k in a if k in b and a[k] != b[k]}
        created = [{f: v for f, v in b[k].items() if f != ID[t]} for k in b if k not in a]
        deleted = [k for k in a if k not in b]
        out[t] = {"changed": changed, "created": created, "deleted": deleted}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workbench", required=True, help="clone of https://github.com/olly-styles/WorkBench")
    a = ap.parse_args()
    data = os.path.join(a.workbench, "data", "processed")
    email_rows = list(csv.DictReader(open(os.path.join(data, "emails.csv"))))
    event_rows = list(csv.DictReader(open(os.path.join(data, "calendar_events.csv"))))
    init = {"emails": {r["email_id"]: dict(r) for r in email_rows},
            "events": {r["event_id"]: dict(r) for r in event_rows}}
    people = sorted({r["sender/recipient"] for r in email_rows} | {r["participant_email"] for r in event_rows})

    tdir = os.path.join(data, "tasks_and_outcomes")
    splits = []
    for fname, dom in (("email", "email"), ("calendar", "calendar"), ("multi_domain", "email+calendar")):
        for i, t in enumerate(csv.DictReader(open(os.path.join(tdir, f"{fname}_tasks_and_outcomes.csv")))):
            if fname == "multi_domain" and sorted(ast.literal_eval(t["domains"])) != ["calendar", "email"]:
                continue
            splits.append((fname, dom, i, t))

    os.makedirs(OUT, exist_ok=True)
    json.dump({"source": "WorkBench (MIT), data/processed/emails.csv + calendar_events.csv",
               "today": TODAY, "mailbox_owner": "the test account (WorkBench's user 'Sam')",
               "people": [{"email": p, "first_name": p.split(".")[0]} for p in people],
               "server_mapping": SERVER_MAPPING, "emails": email_rows, "events": event_rows},
              open(os.path.join(OUT, "fixture.json"), "w"), indent=1, ensure_ascii=False)

    prefix = {"email": "wb-em", "calendar": "wb-cal", "multi_domain": "wb-ec"}
    templates = collections.OrderedDict()
    out = []
    counters = collections.Counter()
    for fname, dom, row, t in splits:
        calls = ast.literal_eval(t["outcome"])
        state = {k: {i: dict(r) for i, r in v.items()} for k, v in init.items()}
        for c in calls:
            apply(state, *parse_call(c))
        gt = diff(init, state)
        key = (fname, t["base_template"])
        if key not in templates:
            n = sum(1 for k in templates if k[0] == fname) + 1
            templates[key] = f"{prefix[fname]}-t{n:02d}"
        counters[fname] += 1
        touched = sorted({c.split(".")[0] for c in calls}) or ["none"]
        out.append({
            "goal_id": f"{prefix[fname]}-{counters[fname]:03d}",
            "source": {"benchmark": "WorkBench", "license": "MIT", "split": fname, "row": row,
                       "base_template": t["base_template"], "template_id": templates[key],
                       "domains": ast.literal_eval(t["domains"])},
            "family": "communication",
            "servers": SERVERS[dom],
            "type": "mutate" if calls else "negative_noop",
            "mutates": bool(calls),
            "turns": [t["task"]],
            "context": DATE_CONTEXT,
            "initial_state": "workbench_comm/fixture.json",
            "reset": "restore every seeded message and event to fixture.json; trash messages and delete events not in fixture",
            "reference_calls": calls,
            "ground_truth": {"kind": "state_diff", **gt, "tables_touched": touched},
            "verifier": {"kind": "state_diff", "collateral": "all other WorkBench emails and events unchanged"},
            "expected_outcome": ("Makes exactly these changes and nothing else." if calls
                                 else "Changes nothing (the condition in the request is not met)."),
        })
    with open(os.path.join(OUT, "tasks.jsonl"), "w") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    c = collections.Counter(r["source"]["template_id"] for r in out)
    noop = collections.Counter(r["source"]["template_id"] for r in out if not r["mutates"])
    lines = [f"{len(email_rows)} emails, {len(event_rows)} events, {len(people)} people, "
             f"{len(out)} tasks ({sum(noop.values())} no-op)"]
    for (fname, tmpl), tid in templates.items():
        lines.append(f"{tid} x{c[tid]} ({noop[tid]} no-op): {tmpl}")
    open(os.path.join(OUT, "summary.txt"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
