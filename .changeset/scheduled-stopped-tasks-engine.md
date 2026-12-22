---
'@namzu/cli': minor
---

A host can now see why a scheduled task is not doing its work, and have the person confirm it again.

- `namzu/schedule/jobs` and `namzu/schedule/job` add `blocked` (`settings`, `watch` or `gate`, with a one-line `detail`) and `form` (a task made with the app's form that waits for its first confirmation). An older application ignores both.
- The desktop confirm review also opens for a task whose folder's Namzu settings changed, and lists the changed files. Confirming accepts the settings as they are then.
- Confirming in the desktop application no longer switches on a task that was switched off. It is confirmed and stays off; resume it to run it.
- A task switched off before anybody confirmed it is reported as `pending-confirmation`, not `paused`, because confirming is its only way on.
