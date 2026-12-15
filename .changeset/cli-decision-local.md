---
'@namzu/cli': minor
---

The `decision` setting now accepts `provider: local`, so a small model running on this computer can answer every decision point (notify, memory, skill, pick, goal, auto routing and the decide tool). Set `decision: { provider: local, url: http://127.0.0.1:11434, model: <name> }`; `timeoutMs` and `apiKeyEnv` are optional. The connection test works for it, and for an address on this computer the privacy note says nothing leaves it. Existing `azure` and `http` blocks keep working as before.
