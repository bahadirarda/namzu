---
'@namzu/desktop': patch
---

Updates no longer run an installer. Namzu downloads and unpacks the next version in the background while it runs; Restart to update, or the next start, opens the new version in a second or two, and the previous version stays as the way back if the new one does not start. The first update from this release is still done by the old way (one last install that converts your folder); after it, no installer window appears for updates. Your conversations and settings are not touched.
