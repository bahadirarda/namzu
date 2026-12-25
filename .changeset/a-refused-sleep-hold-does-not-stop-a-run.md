---
'@namzu/cli': patch
---

A scheduled run no longer stops before it starts when the system refuses to start the program that keeps the computer awake. The run goes on without holding the computer awake, as it already did when that program was missing.
