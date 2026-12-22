---
'@namzu/cli': patch
---

Confirming or waiting no longer loses a scheduled run or a choice of yours.

- Confirming a one-time task while its run is still queued or going keeps that run, and confirming a task that was switched off keeps who switched it off.
- When the computer slept past both the two-hour wait and the task's next time, the old request is declined and the new run starts after it, instead of being skipped.
- An approval time of exactly two hours that you set before upgrading is kept as your own choice.
- Confirming from a desktop application pins a watched tool server as it is now, so a watch whose server changed can be put right there.
- A check you removed or replaced is no longer reported as unable to start, and history lines shown to a host carry no terminal commands.
