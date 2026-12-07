---
"@namzu/cli": minor
---

Each tool server writes its own log to `<NAMZU_HOME>/logs/tool-servers/<name>.log` (environment and header values hidden, rolled over at 5 MB), and the server listing gains an additive `variables` field with the names of the variables a server sets. Nothing existing changes; no action needed.
