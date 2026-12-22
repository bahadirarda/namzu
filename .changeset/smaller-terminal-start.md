---
'@namzu/cli': patch
---

The terminal app opens faster: the message box appears about 40 ms sooner on an Apple laptop (about 255 ms where it was 295), and about 45 to 50 ms sooner on the first start after an update. What it shows and how it takes keys are unchanged.

The shipped JavaScript no longer carries indentation, so the line numbers in a crash log are not comparable with those of earlier versions. Function names are kept, and the source maps next to the files lead to the original lines.
