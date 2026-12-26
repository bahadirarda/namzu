---
'@namzu/sdk': patch
---

A character of several bytes that a running command had only half written when it moved to the background is now whole in the job's output, instead of two replacement characters. A wait for text that contains it now finds it.
