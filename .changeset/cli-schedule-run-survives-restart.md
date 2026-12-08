---
"@namzu/cli": patch
---

A scheduled run started by the scheduler service of a Desktop install on Windows no longer opens a second Desktop that waits on its single-instance dialog; the run now starts as a plain Node and works. A run that loses its process ends `interrupted` with a plain reason (Namzu was closed, restarted or updated) instead of "its process ended", and a child that never writes anything is stopped after two minutes. Nothing to do; no API changed.
