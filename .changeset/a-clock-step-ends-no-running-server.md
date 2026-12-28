---
'@namzu/cli': patch
---

On Linux and WSL, a development server that is still in use is no longer ended when the next Namzu starts after the system clock was stepped, as after a sleep under WSL or a late time sync. The notes in `~/.namzu/dev-servers` now tell processes apart by the start ticks in `/proc`, which the clock does not move.
