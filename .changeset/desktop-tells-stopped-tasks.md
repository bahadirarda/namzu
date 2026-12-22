---
'@namzu/desktop': patch
---

Namzu now tells you when a scheduled task stops itself.

- A notice says that a task switched itself off after failures or too many changes, was switched off by one of its runs, is held or waits to be confirmed, has its watch on hold, has a check that cannot start, or has folder settings that changed. It is told once, when it begins. What already stood that way when you first open this version is not announced.
- A task with changed folder settings says so on the Scheduled page, lists what changed, and can be reviewed and confirmed there.
- Clicking a notice about a task that has no conversation opens that task.

The fields this reads need the matching `@namzu/cli`; with an older one, the settings, watch and check notices do not appear.
