---
'@namzu/cli': patch
---

Commands start on less code, and the terminal app reads about 500 KB less before it draws: each part of the app is now loaded only by what uses it, not by everything that shares the SDK with it. Nothing to change on your side.
