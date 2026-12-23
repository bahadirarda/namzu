---
'@namzu/desktop': patch
---

Typing `@` in the desktop app now offers folders as well as files, each with a folder icon and a `/` after its name. Choosing a folder writes its name into the message and adds it above the box the way a dropped folder is added. The list is read again each time you start an `@`, so what was made since the last one is there, and a read that failed is tried again. The file filter shows matches from the list it last read while it reads again. It works in a conversation with no project too, for that conversation's own files. With nothing typed yet, the list starts with both folders and files.
