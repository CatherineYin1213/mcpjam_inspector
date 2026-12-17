---
"@mcpjam/inspector": patch
---

Align signed-out direct HTTP reconnects with initial connect by dropping stale `localStorage` OAuth token injection, and compare stdio `args` before reusing live CLI-config server connections on reload.
