---
'@namzu/desktop': patch
---

Quitting, or closing a window, now asks about everything it would lose or stop, and names it: unsaved file edits, project instructions and settings, a side conversation, a Quick Entry message or Computer Use bar words that were not sent, attached files and recordings that are not kept, a terminal you used, voice input under way, and a commit, sign-in or engine update still under way. Stay keeps all of it. Where the unsaved work can be saved (file edits and project instructions) the question also offers to save it first. A waiting message is no longer called kept when a file of it is not. A shell nobody typed into asks nothing. Restarting without extensions asks the same way. Two windows saving the same project instructions no longer overwrite each other: the second is told the file changed and stays unsaved.
