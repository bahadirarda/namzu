---
'@namzu/sdk': minor
---

A refused call's `failure` facts carry `refusedBy` (`permissions`, `auto_mode` or `hook`) when the
engine wrote the refusal. The `note` of a refusal that begins "Refused:" is now its first sentence
without that word: the rest is direction for the model, which still receives the whole text.
The refusal of a call that kept failing the same way names nobody: no permission made it.
