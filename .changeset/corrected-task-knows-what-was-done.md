---
'@namzu/cli': patch
---

When a control bar task is stopped before it ends, for example because you
correct it half way by voice, the next request is told which steps had already
been taken on the screen, so that it does not do them a second time. Typed text
and field values are not part of that record.
