---
'@namzu/cli': minor
---

Leaving the terminal no longer ends running work without saying so. When a background command, monitor, agent or workflow is still running (a `!` command and agents started from conversations you have since left included), `/exit` and the second Ctrl+C or Ctrl+D list what would stop and offer "Exit and stop" or "Stay"; the archive question lists it too. The "press again to exit" line counts commands as well as agents. With nothing running you leave at once, as before. `/quit` now does what `/exit` does; a command or skill of your own named `quit` still runs instead.
