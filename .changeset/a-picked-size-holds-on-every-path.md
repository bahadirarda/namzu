---
'@namzu/cli': patch
---

A size picked for a model now holds on the paths that went past it: a fallback takes the size of the
provider and model that run, the trimming done after the prompt cache lapses waits for the size, and
a reopened conversation on a custom endpoint keeps its own.
