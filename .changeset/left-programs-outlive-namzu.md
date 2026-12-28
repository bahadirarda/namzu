---
'@namzu/sdk': patch
---

On macOS and Linux, a program that a command started and left running (`server &`) can go on printing after Namzu closes. Before, its next line ended it, because Namzu held the only reading end of its output. What it prints is still discarded.
