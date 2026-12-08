---
'@namzu/sdk': patch
'@namzu/cli': patch
---

On Windows the model now gets shell guidance that matches the shell it really runs: the `sh` Desktop carries and cmd.exe each get their own text (they got none, or Git Bash's), every Windows shell is told how to stop a program and not to delete paths listed through another shell, and the bash tool no longer says the working directory persists between calls where it does not. A `NAMZU_BASH_SHELL` that is relative, missing or not a bash or sh program is ignored with a plain notice and the shell is looked up as usual, instead of the command failing. Nothing to change on your side.
