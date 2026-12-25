---
'@namzu/desktop': patch
---

The context panel has a "Summarise at" row: pick the size at which Namzu summarises older messages for
the model in use. A size already used up is greyed, a pick made during a reply holds from the next one,
and a pick that could not be kept is said. No row is drawn where the engine offers no size.
