---
'@namzu/desktop': patch
---

Typing `@` in the desktop app now offers folders as well as files, each with a folder icon and a `/` after its name. Choosing a folder writes its name into the message and adds it above the box the way a dropped folder is added. The list is read again each time you start an `@`, so what was made since the last one is there, and a read that failed is tried again. The file filter shows matches from the list it last read while it reads again. It works in a conversation with no project too, for that conversation's own files. With nothing typed yet, the list starts with both folders and files. A project whose sandbox holds no files of this computer offers no folders, since the reply could not open them.

**If you go back to the version before** (Desktop app 0.8.105)

- What you typed or attached in a message box with no project does not show there. It is kept, and is back when you update again.
- Some conversations with no project may not be in the list there. They are back when you update again.
- Before you install 0.8.105, turn off "Download updates automatically" and "Keep the engine up to date", or it updates again.
- Waiting messages do not show there. If you change a setting there, the settings new in this version are forgotten: after you update again, Full access is on in the Computer Use bar, also if you had turned it off.
