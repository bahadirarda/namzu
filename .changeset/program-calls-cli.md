---
"@namzu/cli": minor
---

Models whose model list asks for it now get `run_code`: one small program that searches, reads, edits and runs commands in a single step, so many-file work takes fewer round trips. On a ChatGPT sign-in these are the models the list marks for it; every other model is unchanged, and there is no setting to turn on.

Each call the program makes is shown as its own row and is held to what it would be held to on its own: permission mode and questions, allow and deny rules, hooks, limits, undo and change totals. Stop cancels the program. A turn whose questions are kept for later, such as a scheduled one, does not get it. To refuse it, add a deny rule for `run_code`.
