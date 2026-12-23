---
'@namzu/desktop': patch
---

Clearing the voice history takes effect at once: what is said while the file is being removed is kept,
and a task that was still running does not write the cleared words back. A request typed again after you
gave up the spoken one is written down.
