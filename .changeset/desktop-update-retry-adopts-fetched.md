---
'@namzu/desktop': patch
---

Try again after a failed update now hands over to the version it just fetched, not the older one the failure record names, and a switch that did not happen because the old version was still running says so in plain words instead of asking you to close other windows. If an update keeps failing on an older version, quit Namzu completely (also from the tray), end any Namzu entry left in Task Manager, and start Namzu again: the new version is already unpacked and starts by itself.
