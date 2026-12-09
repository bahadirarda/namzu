---
"@namzu/cli": patch
---

An older Namzu Desktop is no longer offered the Microsoft 365 Copilot sign-in it cannot finish. The engine now lists `m365copilot` as a Desktop sign-in only when the app names `namzu/microsoft-sign-in` at `initialize`, refuses to start it otherwise, and writes "Update Namzu Desktop to sign in to Microsoft 365 Copilot" into the provider row. The Claude and ChatGPT sign-ins and `namzu auth login m365` in a terminal are unchanged; if you use an older Desktop, update it or sign in from a terminal.
