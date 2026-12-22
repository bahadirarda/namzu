---
"@namzu/desktop": patch
"@namzu/cli": minor
---

Where a long conversation is shortened, one quiet line now stays in the transcript with the sizes before and after, and it is still there after reopening. Before, the note disappeared at the next step. The engine's `namzu/conversations/history` reply carries the places in a new optional field, `work.shortenings`; an older app ignores it, and an older engine sends none.
