---
'@namzu/desktop': patch
---

When the app-wide engine is replaced (an engine update, or one that stopped answering), the new one now starts only after the old process has ended, so two never run at the same time. The same holds when a fetched engine fails its first start and the built-in one is tried. Closing the app during that second try starts no further engine, and an engine that answers and breaks at once counts as a failed start. Quitting while a sleeping project's engine is waking starts none.
