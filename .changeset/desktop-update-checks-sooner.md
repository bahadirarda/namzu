---
'@namzu/desktop': patch
---

Desktop notices a new release within minutes instead of hours. It checks the update feed and the engine's feed every 15 minutes while it runs (a conditional request, so an unchanged feed costs a 304), and also when the window gains focus, the computer wakes or unlocks or the network comes back, if the last check is five minutes old. A failed check backs off up to an hour. A new version still downloads in the background and shows "Restart to update" as before.
