---
'@namzu/sdk': major
---

**What breaks:** a reply that is already under way no longer runs the once-per-message plugin hooks again.

- `turn_start` no longer runs on a resumed turn.
- `user_prompt_submit` and `subagent_start` no longer run on a resumed turn, or on a new turn whose only new message is a runtime reminder. Before, they could be handed an empty or runtime-written prompt. What they added the first time is recorded and given to the continued turn. A message queued during a pause is still submitted.

**What to do:** do not rely on these hooks to run on every resume. Do such work in your host before you call `query()` with `resumeFromCheckpoint`. There is no setting for the old behaviour. A turn paused by an earlier release runs `user_prompt_submit` once more, with the words it began with.

`lastPromptText` now skips project instruction messages and the runtime's own reminders, so it returns what a person asked.

A turn that is resumed, or that goes on from a cut reply, now keeps what it had:

- Changed project instructions are read and input guardrails see them. Guardrails also see a queued message when an approved tool call is waiting, and a turn they refuse no longer leaves its approval pending.
- A queued message whose turn cannot start stays queued, and its stored attachments reach the model. One whose stored attachment can never be read is dropped, so that it does not stop the turns after it.
- Time spent, failed requests included, and the auto-continue and Stop-hook limits carry over.
- A title or summary request to a model without a price no longer stops it under a cost limit.
- A pause after a completion check or a nudge resumes with the answer and the request. A finished worker's result delivered before the pause is still there. Resuming after a tool call no longer records a shortening that did not happen.

New: the session log gains two ignorable records, `turn_hook_context_recorded` and `turn_approval_policy_recorded` (`TurnHookContextRecordedRecordSchema`, `TurnApprovalPolicyRecordedRecordSchema`). `TurnRecorder.awaitRestored` and `trailingTurnContext`, `CheckpointManager.carryElapsed`, `mark` and `createAtMark`, `SessionTokenBudget.uncostedDescendantTokens` and `hookContext` on a turn's begin draft are new too. Logs without the records read as before.
