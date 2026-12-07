---
'@namzu/sdk': patch
---

The `bash` tool now sets `GIT_EDITOR=true` for commands on macOS and Linux, as it already did on Windows. A bare `git commit` or `git rebase --continue` finishes or fails at once instead of opening an editor and waiting for the command's timeout. A `GIT_EDITOR` set in your own environment is replaced for those commands; run `git -c core.editor=... ` yourself outside the tool if you want an editor.
