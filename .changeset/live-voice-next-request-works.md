---
'@namzu/desktop': patch
---

Live voice on macOS: after you stop something, your next request works in full.

- A command that does not say which picture it was planned on is held back only until your next request is under way, or a command planned on a picture from after the stop arrives, and for two seconds at most. Before, a session could keep skipping such keys, text, clicks and drags until it ended, also after a system shortcut or a gap in the picture.
- A move that does not say its picture time now places the pointer, so clicks and drags after it work.
- Letting go is never ignored. A release that cannot be matched with the button that is down lets it come up where it went down, without a drop.
- A command that was taken back or came too late no longer lets go of a newer drag.
- A move that did not happen no longer decides where a later click goes.
