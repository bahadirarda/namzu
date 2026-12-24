---
'@namzu/desktop': patch
---

Typing `@` in the desktop app now offers folders as well as files, each with a folder icon and a `/` after its name. Choosing a folder writes its name into the message and adds it above the box the way a dropped folder is added. The list is read again each time you start an `@`, so what was made since the last one is there, and a read that failed is tried again. The file filter shows matches from the list it last read while it reads again. It works in a conversation with no project too, for that conversation's own files. With nothing typed yet, the list starts with both folders and files. A project whose sandbox holds no files of this computer offers no folders, since the reply could not open them.

**If you go back to the version before** (Desktop app 0.8.105)

- Once this version has shown a message box with no project, 0.8.105 cannot read the saved list of conversations and drafts. Unsent words, attached files and pins are lost there, and conversations with no project may leave the list.
- Before you install 0.8.105, quit Namzu and copy the `desktop-conversations*` and `desktop-draft-attachments*` files in `%APPDATA%\Namzu`. Put them back after you update again.
- Also turn off "Download updates automatically" and "Keep the engine up to date" first, or it updates again.
- Waiting messages do not show there. If you change a setting there, the settings new in this version are forgotten: after you update again, Full access is on in the Computer Use bar, also if you had turned it off.
