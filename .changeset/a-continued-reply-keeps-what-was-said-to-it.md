---
'@namzu/sdk': minor
'@namzu/cli': patch
---

Fixes for a reply that is resumed or carried on after it was cut off:

- A provider pause after a completion check or a nudge resumes with the answer and the request, not from before them.
- A changed project instruction is what the input guardrails see before an approved call runs, and it is no longer taken for the text of a queued message.
- A queued message whose turn could not start, because its attachment or the project instructions could not be read, stays queued in its place. A message whose stored attachment can never be read is dropped, so it does not stop the replies after it.
- A queued message no longer starts the auto-continue and Stop-hook limits again.
- A turn that an input guardrail refuses on resume no longer leaves its approval pending.
- Under a cost limit, a child agent's spend at no known rate is counted after a resume again; only requests made beside the turn are left out.
- A long first message is read back in full, and a failed write of turn metadata no longer leaves a turn without its prompt.

`lastPromptText` now skips project instruction messages, and `SessionTokenBudget.uncostedDescendantTokens` is new.
