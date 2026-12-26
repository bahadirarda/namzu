---
"@namzu/sdk": minor
"@namzu/computer-use": minor
---

After an action, computer use now waits for a slow screen instead of looking half a second in. A window that changed and went quiet, or did not change, is answered as fast as before. One that is still changing when the half second ends gets up to two seconds in all, on macOS and Windows; on a Mac so does one whose app stopped answering or whose web page started loading. When the window had still not come to rest, the result says so rather than that the screen did not change. A host's `settle` receives the ceiling as `maxMs` and may answer with `unfinished`; a host that ignores both behaves as before. Linux keeps the fixed wait.
