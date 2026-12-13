---
"@mcpjam/inspector": patch
---

The G2O (local) swarm now runs WorkBench on Jira WB (Atlassian MCP v2). Linear WB takes its own API key (`G2O_LINEAR_WB_API_KEY`), so it no longer collides with the shared eval Linear credential. Each run checks that every fixture issue is visible before it starts. A new `scripts/bootstrap-local.sh` sets up every eval MCP server and the swarm's model in one command.
