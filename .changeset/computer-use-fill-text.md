---
'@namzu/computer-use': patch
'@namzu/sdk': patch
---

`ui_act set_value` now fills message boxes, editors and web text fields that ignored the value call: it types the text into the box (pasting a long one and restoring the clipboard) after confirming the focus is in that window, and the result says which path worked. A box that shows only its hint is listed as `(empty)`, and a hint that is still there after typing is reported as unverified. Line breaks are entered as Shift+Enter and never send; password-like fields are never typed into. Nothing to change for callers; a `set_value` on a text box that used to fail with "the control still holds ..." can now succeed.
