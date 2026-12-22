---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

What a conversation shows now matches what happened.

- `@namzu/sdk`: a live `tool_call` update carries `skipped: true` for a call a hook skipped, and a number question's facts carry its `unit`. A question longer than 2,000 characters is cut, ending in an ellipsis, in the facts a host draws after it was asked.
- `@namzu/cli`: the desktop history sends the public text items of a reply that had several (`messages[].textParts`), and keeps the answered questions and decided plans that a shortening removed with their turns (`work.shortenings[].decisions`). An older application ignores both.
- `@namzu/desktop`: a failed edit, read or web step is no longer counted as done and is flagged on its line; a screen reader hears new failures; a skipped plan review no longer reads as approved; a commentary-only reply is not shown twice; commentary stays after reopening; file cards hang under the answer, not under a progress note.
