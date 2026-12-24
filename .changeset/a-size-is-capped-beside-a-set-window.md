---
'@namzu/sdk': patch
---

The provider's own compaction limit now caps an auto-compact size when `contextWindowTokens` is set
too. Without a size, a set window keeps overriding the limit as before.
