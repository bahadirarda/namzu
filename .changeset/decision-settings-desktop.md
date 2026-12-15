---
'@namzu/cli': minor
---

The engine host now answers four questions for the Desktop app's Decision model settings: `namzu/decision/read` (where the decision model runs, its points and, on this computer, the servers and curated models found), `namzu/decision/set` (through an API, on this computer or off, and each point's switch), `namzu/decision/test` and `namzu/decision/get` (a download through Ollama, only after the app sends the person's confirmation). An app that does not list these methods keeps the settings row that points at the config file. Choosing Off in the app records the same "do not ask again" answer the terminal's Off does. A key sent here goes to the private credential store and is never returned.
