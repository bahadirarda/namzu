---
'@namzu/cli': patch
---

The terminal app opens faster, and most other commands start sooner too: each part of the app is loaded only by what uses it, and there are fewer files to read before the first screen. What you see and how keys are taken are unchanged.

The shipped JavaScript no longer carries indentation, so the line numbers in a crash log are not comparable with those of earlier versions. Function names are kept, and the source maps next to the files lead to the original lines.
