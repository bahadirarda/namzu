---
"@namzu/cli": major
---

**What breaks:** in the terminal, only a `/` command or a `!` line is read as a command, and everything else is sent as written. No setting restores the two shortcuts that are gone:

- A sentence no longer switches the model. Use `/model <name>` or the `/model` picker.
- The `#` memory shortcut is gone. A line that starts with `#` is now **sent to the model**. Use `/memory add <text>` to save a note without sending it.

Also:

- A message that starts with a file path (`/Users/me/report.pdf summarise this`) or a comment (`//`, `/*`) is sent instead of refused as an unknown command.
- `/undo`, `/checkpoint`, `/fork`, `/settings`, `/plugins` and `/orchestrate` still work, but the command menu and `/help` list only `/rewind`, `/branch`, `/config`, `/plugin` and `/hypermode`.
- A pasted text stays in the message box up to 10 lines and 1000 characters (lower in very short windows). Longer pastes are still shown as a chip.
