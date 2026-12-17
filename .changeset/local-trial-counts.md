---
"@mcpjam/inspector": patch
---

Reject invalid trial counts before starting local evaluations so completed runs cannot silently contain fewer trials than requested due to malformed input.
