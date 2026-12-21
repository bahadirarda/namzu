---
"@namzu/desktop": patch
"@namzu/cli": patch
---

A voice request that the Computer Use bar drops before anything runs is no longer lost. Until now, a request the model sent while the person was still talking was dropped without a word, and the bar stayed on Listening: for example, text to type, or a task whose picture no longer matched. The model now gets the same answer the live session gives, `skipped` with `stale_context`. It then sends the request once more, from the current picture, after the person has finished.

While the person is speaking, the answer waits until they stop, or at most 2.5 seconds. It is not sent if the model has already sent a newer action, so a request runs once. A request that already ran or failed is never asked for again. The same goes for anything that comes with a typed question, which stays read-only.
