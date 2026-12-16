---
"@mcpjam/inspector": patch
---

Servers preloaded from a config file now connect a few at a time instead of one after another, so the eval server list is ready in about 1.5 s rather than 3. OAuth servers still connect one at a time.
