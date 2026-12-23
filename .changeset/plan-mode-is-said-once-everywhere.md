---
'@namzu/cli': patch
---

Plan mode is now told to the model in one way on every path, as a note in the conversation:

- `namzu exec --permission-mode plan` was never told it was in plan mode. It is now: it reads, gives the plan as its reply and stops.
- In a client without a plan approval screen, and on a resumed turn, the plan instructions no longer sit in the system prompt, so switching the mode no longer rewrites it.
- A resumed turn with a plan file gets the same plan-mode notes as the turn it resumes.
- Leaving plan mode is said once.

What may be written in plan mode is unchanged.
