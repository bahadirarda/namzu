---
'@namzu/computer-use': patch
'@namzu/cli': patch
---

Turning computer use off now stops live voice input inside the host too, also while an input is still being checked. With the host's `allowed()` reader answering false, `liveInput` and `pressLiveSurface` send nothing and answer `refused` with cause `unavailable`, and `pressApplicationIcon` presses nothing. What is already held is still let go.
