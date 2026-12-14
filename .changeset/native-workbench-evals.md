---
"@mcpjam/inspector": patch
"@mcpjam/sdk": patch
---

Local Evaluate recognizes GPT-6.1 Terra on Codex 0.163.0 and Copilot CLI 1.0.92. Copilot CLI was tested with a simulated provider. The SDK maps the OpenAI Terra model ID to its native name.

G2O (local) can run the agent through Codex App Server at medium reasoning while keeping the simulated user and judge on the configured model API. Existing runs continue to use Direct API by default.
