---
"@mcpjam/inspector": patch
---

G2O-Bench fixtures can be locked across machines: set G2O_ENV_LOCK_D1_ACCOUNT_ID, G2O_ENV_LOCK_D1_DATABASE_ID and G2O_ENV_LOCK_D1_API_TOKEN, and runs on different computers that share a test account take turns through a Cloudflare D1 table instead of resetting each other's data.
