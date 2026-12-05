---
'@namzu/cli': patch
'@namzu/sdk': patch
'@namzu/desktop': patch
---

A slow engine no longer shows the red "Namzu did not answer" banner in Desktop. A request that takes over 30 seconds shows a quiet "Still working on it" notice and is still answered; an engine that says nothing for two minutes is restarted and reconnected by the app, and the conversation continues. On Windows, a settings save waits for its permission checks at most 6 seconds in all (3 per helper program) and no longer re-checks a folder it already could not narrow, and ending a tool's process tree waits at most 5 seconds. Desktop also says plainly when `NAMZU_HOME` was changed in Windows after the app started. No change is needed from callers.
