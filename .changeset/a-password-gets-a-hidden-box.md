---
'@namzu/cli': minor
'@namzu/desktop': patch
---

A command that asks for a password can now get one. When SSH, Git over HTTPS or `sudo` run by the agent asks for a passphrase or a password, you get a box that hides what you type, in the terminal and in the desktop app. What you type goes to that program and nowhere else: not to the model, the conversation, a log or the clipboard. Only those programs can ask, your own `SSH_ASKPASS` or `SUDO_ASKPASS` is kept, and runs with nobody to answer fail at once as before. Not available on Windows.
