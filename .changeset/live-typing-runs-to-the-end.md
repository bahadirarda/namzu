---
'@namzu/computer-use': patch
---

Text typed by a live session on macOS is no longer cut off partway. The time limit of a request now only says by when typing has to start, and a change of the focused field within the same window no longer stops it; a password field, also one that only marks its contents as protected, another window and the person's own input still do. A request that is typing has 12 seconds to finish. A text that does stop partway now says which check stopped it, as `cause` on the `uncertain` reply.
