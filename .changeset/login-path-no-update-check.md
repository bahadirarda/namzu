---
'@namzu/sdk': patch
---

Reading the login shell's `PATH` sets `DISABLE_AUTO_UPDATE=true` for that one shell, which tells a shell framework such as Oh My Zsh to skip the check for its own update. That check takes time, and when the shell does not answer within the limit, the folders of your version managers are missing for commands. Your terminal and the commands that run later do not get the variable.
