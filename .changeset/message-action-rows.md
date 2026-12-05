---
'@namzu/desktop': patch
---

The buttons under a message line up and explain themselves. Under your own message: the time, Fork from here, Rewind to here, Edit message and Copy message, right-aligned. Under a reply: Copy reply, Branch from here, Read aloud, Retry and the time, aligned with the reply text. Every button has a two-line tooltip, and a message's time reads "Just now" or "Today" with the full date on hover. Nothing to change on your side.

Two things are no longer shown in a reply: the "Done in 3m 16s · 1 file +1 −0" line under it (the Changes button in the top bar opens the same files), and rows like "Loaded tools: task_create, task_update", which were the app loading tools for the model. Undo and Redo of a whole reply, which were in that line, are now at the top of the Changes pane: each reply that changed files has a group there with "Undo these changes" and, after an undo, "Redo", with the same preview and confirmation as before.
