---
"@namzu/desktop": patch
---

A command or action that failed and then worked later in the same reply (the same command, or the same tool on the same file or target) is no longer counted as failed on the reply's work line. Its own row still says "Failed". Failures nothing made good, and actions the rules refused, are counted as before.
