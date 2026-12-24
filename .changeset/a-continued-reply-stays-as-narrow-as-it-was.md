---
'@namzu/cli': patch
---

Fixes for going on with a paused or cut-off reply:

- A running scheduled job can no longer be continued from another terminal before the scheduler has noted which conversation it is in.
- `namzu drain` continues a turn with the `--tools` and `--disallowed-tools` tool list it was started with.
- A scheduled job answered in the terminal has its own `schedule_self` tool where the terminal's tool list allows it, and in plan mode is not asked for a plan file it does not have.
- A token target set in a message still holds after a second interruption, also for a long message.
- A queue held by a failed attempt is released when a later attempt finishes, and a reply cannot be continued again while the last attempt is still settling.
- In the desktop app, Retry keeps the model Auto had chosen after the engine restarts, and a message written during a reply is tracked across automatic retries.
