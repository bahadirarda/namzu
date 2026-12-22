---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Scheduled tasks: fixes for waiting runs, Run now, retries and permissions saved for later runs. Nothing stored is rewritten; new fields are ones an older Namzu ignores.

- "Also in later runs" now allows the approved tool only. A file rule saved for reading or editing no longer covers the sibling tools, and an older Namzu running beside this one asks again instead of reading it broadly.
- A waiting run takes one answer. A terminal answer is used only if the run still waits on exactly what was shown and nobody answered it first (Desktop, the scheduler or another terminal); otherwise nothing is saved or continued and you are told why.
- A decline is recorded as yours, not as a rule's block. A wait that ends unanswered is said where it happens: notifications, the task card and the terminal, which also says when a waiting run will be declined.
- Run now is written down before it is confirmed to you, is refused for a task that changed or whose folder settings changed, and no longer runs beside a waiting retry. A task edited before the run starts is not run, and its history says so. A task changed to run only by hand starts nothing that was already due.
- When the scheduler does not answer a Run now in time, you are told that it is not known yet whether the run was queued, instead of that nothing is running.
- A waiting Run now or retry is kept where an older Namzu neither starts nor drops it; it starts when this version schedules again.
- A scheduler that lost its turn while the computer slept writes nothing more over the one that took over.
- Retries: a run whose check command already ran is not tried again, a task edited since is not retried, notes you left are kept for the next try, and the last failed try is announced.
- The terminal shows a task that is switched on but cannot run as blocked, with the way on. `schedule confirm` releases a watch whose server changed.
- Desktop: each new request of a waiting run is notified, old history entries of a moved task open in the folder they ran in, the computer stays awake while the app's own scheduler runs a task, and a clock set back no longer silences notifications.
- The desktop host's job list, history and service answers carry three new optional fields (`activeRun.since`, `folder`, `scheduling`).
