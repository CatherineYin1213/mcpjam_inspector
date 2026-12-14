---
"@mcpjam/inspector": patch
---

Evaluate and the G2O (local) swarm now restore Linear WB and Jira WB to their fixture around each use. An Evaluate iteration on either server waits its turn, starts from the fixture and puts it back afterwards, so several client and model combos can run the same write tasks. A swarm run holds the environment until it has reset it.
