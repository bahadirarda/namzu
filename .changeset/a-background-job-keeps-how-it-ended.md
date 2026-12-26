---
'@namzu/cli': patch
---

A reopened conversation now says how its background commands ended. A command stopped from the list of background work between replies, one that finished on an idle screen and one stopped because Namzu was closed were all shown as still "Running in the background". Closing the terminal or sending the process a stop signal now also waits for the session to close before the process leaves, so its `session_end` hook runs.
