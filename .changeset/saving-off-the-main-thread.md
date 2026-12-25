---
'@namzu/desktop': patch
---

The window no longer stops while drafts and waiting messages are saved: both files are now written off the main process, in order, and everything still waiting is written before the app quits or the computer ends the session. A message is on disk as possibly sent before the engine is asked, so a crash at that moment neither loses it nor sends it again. A save that fails is said once, instead of failing the action you took. Conversations nobody has on screen let go of their history (beyond the ten most recently used, or after three hours) and read it again when opened. A line in the log about a frozen window now says how much processor time the app used, what it was doing and whether the computer was asleep.
