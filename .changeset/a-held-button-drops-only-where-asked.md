---
'@namzu/desktop': patch
---

Live voice on a shared screen: when something else comes while a button is held for a drag, such as
a spoken answer, nothing is dropped and the commands sent with it after that do not run. A button or
key press that went out as the picture stopped is reported as interrupted, so it is not made a
second time. A muted voice no longer ends while a key, click or text is still going out. A pointer
move planned on a display that is no longer the shared one draws nothing and is reported as skipped.
