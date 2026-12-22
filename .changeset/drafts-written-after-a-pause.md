---
'@namzu/desktop': patch
---

Typing no longer writes the drafts file for every key, which could stall the app on a slow disk. A draft is written a moment after you pause (within two seconds while you keep typing) and before quit. A write that fails is shown as a notice.
