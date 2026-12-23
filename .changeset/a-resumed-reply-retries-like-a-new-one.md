---
"@namzu/cli": patch
"@namzu/desktop": patch
---

A reply that is resumed (by Enter, `/resume`, the automatic try after a pause, or `namzu exec --wait-for-provider`) now retries as a new one does: up to ten tries instead of three, and on the screen a reply cut after some text starts over instead of pausing again. The desktop app's Try again and automatic retry, and resumed scheduled runs, follow the same rule.
