---
'@namzu/desktop': patch
---

In live voice, text that is being typed when a safety check starts now waits for
the check. If the check allows it, typing goes on where it stopped; if not, no
more of it is typed. Before, it was thrown away whatever the check said.
