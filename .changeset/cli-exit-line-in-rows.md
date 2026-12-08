---
"@namzu/cli": patch
---

A command that answers with a non-zero exit (a `grep` that finds nothing) still reads as its plain answer in the detailed transcript now that the model's text carries an exit-code line.
