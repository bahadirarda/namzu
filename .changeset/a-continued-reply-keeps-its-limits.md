---
'@namzu/sdk': minor
'@namzu/cli': patch
---

A reply that is continued keeps what it had before it stopped:

- A scheduled run answered in the terminal keeps the job's rules and mode through further pauses, also for what it delegates, and follows a permission change made while it runs.
- The turn's time, spend and token target, its auto-continue and Stop-hook limits, and the text a hook added are no longer reset or lost. A hook runs for a message that was queued during the pause.
- A message delivered during the reply, and a tool call waiting for approval, stay in the history when the reply is continued or project instructions changed. Plan mode refuses the waiting change.
- In the desktop app, Retry keeps a narrowed tool set and the small model, and updates usage, context and the title. A reply Auto routed goes on with the same model while the app stays open.
- The "Worked for" line counts the whole reply.

SDK: `TurnRecorder.awaitRestored`, `CheckpointManager.carryElapsed` and the `hookContext` field of a turn's begin draft are new.
