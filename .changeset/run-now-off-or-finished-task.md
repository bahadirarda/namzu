---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Run now starts a task that is switched off or finished, as long as it is still confirmed and not past its end date. It runs once and the task stays off or finished. `namzu schedule run <job>` does the same, where it used to refuse.
