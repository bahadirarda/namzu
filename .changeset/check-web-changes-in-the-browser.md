---
'@namzu/cli': minor
'@namzu/desktop': patch
---

In a project with a `.namzu/launch.json`, Namzu now checks a change to its web files in the Browser pane before it says it works: the page's errors, the server's log, failed requests and the control it changed. Turn it off per project with "Auto-verify changes" in the Browser pane's page menu, which writes `autoVerify` into that file and keeps the rest of it.
