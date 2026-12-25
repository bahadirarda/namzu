---
'@namzu/cli': patch
'@namzu/sdk': patch
---

Scheduled tasks pause, resume and end the same way on every path.

- `/schedule pause|resume` and the model's `schedule` tool now follow the same rules as `namzu schedule pause|resume`: only a paused task can be resumed, a finished task cannot be switched on again, and resuming drops resource updates that waited while the task was off.
- A task whose end date has passed, or a one-time task whose time has passed, cannot be resumed. A task past its end date cannot be run with Run now either.
- Confirming or saving such a task leaves it `expired` and says so. A task no scheduler has looked at yet counts from its last change, so what came due before you confirmed or resumed it is not run.
- A one-time task no longer stays `active` with no next run: one already stuck like that becomes `expired` at the scheduler's next look, and one that ran for its time becomes `completed` even if it was switched off meanwhile.
