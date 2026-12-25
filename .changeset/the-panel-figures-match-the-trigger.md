---
'@namzu/cli': patch
---

The desktop host's context report keeps the same room for a reply as the engine does on a model with
a small output limit, and no longer counts part of a nearly full conversation as free space when the
reserve in force is smaller than the usual one.
