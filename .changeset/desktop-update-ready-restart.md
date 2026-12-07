---
"@namzu/desktop": patch
---

Restarting to update no longer opens an "Installing update" window on an installed copy: Restart waits for an unpacking that is still running, switches at once and shows at most a small "Restarting to update..." line. The update log records the feed line as info and names why an update step failed (network, http, parse, verify, no feed).
