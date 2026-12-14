#!/usr/bin/env python3
"""Load each eval server's test account with its fixture, or reset it after a goal.

    python3 scripts/seed_env.py                      # dry run for every server: what would change
    python3 scripts/seed_env.py --apply              # seed every server that has credentials
    python3 scripts/seed_env.py --apply stripe gmail # only these servers
    python3 scripts/seed_env.py --apply --prune ...  # also remove objects an agent created
    python3 scripts/seed_env.py --apply neon --category chinook   # restore one MCPMark database

Seeding and resetting are the same operation: make the account match the fixture.
Run it once to load the data, then after each goal (with --prune) to undo the
agent's changes. Credentials come from ~/.mcpjam/eval.env and the Google sign-in in
~/.mcpjam/tokens/google.json, written by `npm run eval:setup`; values are never printed.

Servers and what they need beyond eval.env's existing keys:
  neon, supabase   NEON_DATABASE_URL / SUPABASE_DATABASE_URL (direct connection string of a
                   writable eval project) and the psql / pg_restore client tools
  gsheets          Google sign-in (spreadsheets scope, already requested)
  gcalendar        Google sign-in (calendar.events scope, already requested)
  gmail            Google sign-in with gmail.modify (not requested yet; see docs)
  stripe           STRIPE_AGENT_KEY, or STRIPE_SEED_KEY if the agent key cannot write customers
  paddle           PADDLE_SEED_API_KEY (the eval key is read-only)
  cloudflare       CLOUDFLARE_SEED_API_TOKEN (the eval token is read-only)

Linear, Jira and GitHub were seeded for dataset v1 (271/271 rows each). Notion and
GitHub MCPMark tasks use MCPMark's own templates. Literature, web search, Excalidraw
and draw.io need no seed data.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from seed import billing, cloudflare, google, postgres  # noqa: E402
from seed.common import SeedError, load_env  # noqa: E402

SERVERS = {
    "neon": lambda env, a, p, c: postgres.sync("neon", env, a, c),
    "supabase": lambda env, a, p, c: postgres.sync("supabase", env, a, c),
    "gsheets": lambda env, a, p, c: google.sync_sheets(env, a, p),
    "gcalendar": lambda env, a, p, c: google.sync_calendar(env, a, p),
    "gmail": lambda env, a, p, c: google.sync_gmail(env, a, p),
    "stripe": lambda env, a, p, c: billing.sync_stripe(env, a, p),
    "paddle": lambda env, a, p, c: billing.sync_paddle(env, a, p),
    "cloudflare": lambda env, a, p, c: cloudflare.sync_cloudflare(env, a, p),
}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("servers", nargs="*", metavar="server",
                        help=f"default: all ({', '.join(SERVERS)})")
    parser.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    parser.add_argument("--prune", action="store_true", help="also remove objects not in the fixture")
    parser.add_argument("--category", help="neon/supabase: restore this MCPMark sample database")
    args = parser.parse_args(argv)
    names = args.servers or list(SERVERS)
    unknown = [n for n in names if n not in SERVERS]
    if unknown:
        parser.error(f"unknown server {', '.join(unknown)}; choose from {', '.join(SERVERS)}")
    if args.category and not set(names) <= {"neon", "supabase"}:
        parser.error("--category applies only to neon and supabase")
    env = load_env()
    failed = 0
    for name in names:
        try:
            print(SERVERS[name](env, args.apply, args.prune, args.category).report(), flush=True)
        except SeedError as err:
            failed += 1
            print(f"✗ {name}: {err}", flush=True)
    if not args.apply:
        print("\nDry run only. Add --apply to write.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
