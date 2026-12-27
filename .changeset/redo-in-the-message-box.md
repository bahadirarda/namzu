---
'@namzu/cli': minor
---

The message box has redo. After undo (`Ctrl+-`), `Alt+Shift+Z` puts back what undo took out, one step at a time, with the cursor, attached files and pasted blocks as they were. Typing anything new after an undo leaves nothing to redo. The action is `chat:redo` in the keybindings file.
