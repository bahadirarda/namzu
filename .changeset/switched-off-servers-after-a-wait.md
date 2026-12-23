---
'@namzu/cli': patch
'@namzu/desktop': patch
---

A tool server switched off or removed while a task waits is no longer used when the task goes on. This covers automatic and manual retries in the app, a conversation kept open for work still running, and the wait for a provider in `namzu exec` and scheduled runs. A server named with `--mcp-config` stays.
