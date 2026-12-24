---
'@namzu/sdk': minor
---

A hook for a submitted prompt or a starting subagent now runs once for a message. A resumed turn, and a new turn that only carries a runtime reminder, no longer run `user_prompt_submit` or `subagent_start` again (before, the hook was handed an empty or a runtime-written prompt); what the hook added the first time is recorded and given to the continued turn. A resumed turn no longer runs `turn_start` again, and it reads the project instructions again.

The session log gains an ignorable `turn_hook_context_recorded` record, exported as `TurnHookContextRecordedRecordSchema`. `lastPromptText` now skips the runtime's own reminders.
