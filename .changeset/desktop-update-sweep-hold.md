---
'@namzu/desktop': patch
---

Desktop no longer deletes an update it is unpacking in the background. A cleanup that runs a minute after start could remove the half-unpacked copy, so Restart installed the update the slow way. Nothing to do on your side.
