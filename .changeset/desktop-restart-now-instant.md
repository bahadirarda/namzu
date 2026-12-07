---
"@namzu/desktop": patch
---

Restart now is instant. "Namzu X is ready. Restart to update." appears only after the new copy is unpacked, so the button never waits for it, and the restart no longer waits for the Pal computer's machine to stop (a stop that could take about 5 seconds) or for a process sweep an installed copy does not need. The log gains a `shutdown_timing` line per shutdown phase.
