---
'@namzu/cli': patch
'@namzu/desktop': patch
---

On Windows, a terminal whose program ends by itself no longer leaves a thread behind in the engine. Before, each one kept a thread until the engine stopped.
