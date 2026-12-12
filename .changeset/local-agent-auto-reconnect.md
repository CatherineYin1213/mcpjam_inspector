---
"@mcpjam/inspector": patch
---

Restore a local agent's Playground session on its own when it ended only because the Inspector restarted, with up to three tries, instead of asking for a Reconnect click. The composer now says why an agent can't take a message: not connected, no session, session ended, waiting for approval, or still starting.
