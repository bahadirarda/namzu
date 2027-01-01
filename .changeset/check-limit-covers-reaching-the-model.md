---
'@namzu/cli': patch
'@namzu/desktop': patch
---

The 90 second limit of an automatic permission check in Auto mode now includes getting hold of the model that checks. A check whose model never becomes available (a sign-in that does not answer, for one) ends as any check with no verdict does, and the turn goes on.
