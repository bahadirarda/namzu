---
"@namzu/desktop": patch
---

A message is sent or queued only after it is on disk; when the disk cannot be written, the words stay in the box and you are told. A message for a running reply leaves the box at once, so what you type next is not joined to it, and comes back if it is not taken. If the file that holds waiting messages cannot be changed (a newer Namzu wrote it), nothing is queued and the message stays in the box. Saving the project list no longer holds up the window, and a conversation whose replies could not be saved is not unloaded.
