---
'@namzu/desktop': patch
---

"Restart to update" pressed in Settings now restarts when nothing is in the way, instead of waiting for Settings to be closed, and a notice on screen no longer holds it back. A restart now also waits, and says so, while an edit or a message is not saved or sent (a temporary side conversation included), while a terminal you used or started a task in is still open, while voice input or a screen recording is under way, while the Computer Use bar holds unsent words or queued requests, while a scheduled run waits for your answer, while a commit is being made, while Quick Entry is open or holds something not sent (a box you left empty does not count), or while a program is updating. Switching to a newer engine waits for such terminals, for side conversation replies and for a commit too. Trying again after a failed update waits for running work the same way the first try does.

A failed update also says more truthfully why: a folder Namzu may not write to and a full disk are no longer reported as a lost connection, an update that cannot be unpacked is reported without closing the app, and "Close the other copy and update" closes only the copies it named.

A line sent from Quick Entry now always gets a conversation of its own, so it no longer replaces text you had left unsent in a project's new conversation.
