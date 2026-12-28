---
'@namzu/desktop': patch
'@namzu/cli': minor
---

`/init` in the app writes AGENTS.md. Choosing it in the message box sends `/init` and the reply reads
the project and writes the file. In a project that already has an AGENTS.md nothing is sent and the
app says so.
With no connection it waits, as a message does, and goes out when the connection is back.
