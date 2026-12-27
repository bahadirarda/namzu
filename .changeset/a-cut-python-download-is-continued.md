---
"@namzu/cli": patch
---

A Python download that is cut off, for example because a short `namzu exec` run ended before it finished, is now continued by the next attempt instead of starting from the beginning. What has arrived is kept under `~/.namzu/runtimes` until there is a runtime; a refusal that passes does not lose it, and a sign-in page answered in the archive's place is not kept.
