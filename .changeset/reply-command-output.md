---
'@namzu/desktop': patch
---

A command run from its box in a reply now shows what it prints under the box, with a Stop button while it runs and a way to its terminal. The button is also offered on Windows where the terminal is PowerShell, and on a plain text block that holds one command. The command is handed to the new terminal's shell instead of being typed at its prompt.
