---
'@namzu/desktop': patch
'@namzu/cli': patch
---

After the app is reopened, a background command's row says how it ended (finished, failed or stopped) instead of only that it was started. A command whose end was never recorded still reads as started.
