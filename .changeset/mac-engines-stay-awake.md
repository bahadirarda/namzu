---
"@namzu/desktop": patch
---

If you build the app for macOS yourself: a project's engine is no longer stopped after a minute away because the computer was wrongly read as low on memory, so going back to another project no longer waits for it to start again. Engines still stop after 15 minutes unused and when too many are awake.
