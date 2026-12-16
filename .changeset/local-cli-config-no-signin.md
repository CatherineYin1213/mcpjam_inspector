---
"@mcpjam/inspector": patch
---

Servers preloaded from a config file (for example `npm run dev:eval`) now connect locally without signing in. Signed-out connections use this machine's local secrets, and first-run onboarding no longer covers or redirects away from Servers once those servers are added.
