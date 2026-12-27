---
'@namzu/cli': minor
---

You can stop Namzu from going on by itself after a usage limit: turn off "Go on after a limit" under Conversation in `/config` (`tui.continueAtUsageLimit: false`). The reply then stays paused and Enter continues it. Threads waiting on a limit wait for Continue as well. It is on by default.
