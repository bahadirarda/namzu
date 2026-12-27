---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A server or other background command that Namzu started only to check something now counts as work to stop once the check is done. One you asked for, or are using, keeps running. Stopping one that was only its own check is no longer announced. The note about running work no longer tells the model to leave a background command alone; it still tells it not to poll it.
