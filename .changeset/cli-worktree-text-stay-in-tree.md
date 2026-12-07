---
'@namzu/cli': patch
---

The environment text for a linked git worktree now tells the model to run every command and edit from that directory, not the main checkout, and warns that the stash is shared across worktrees. The note about added directories says relative paths resolve against the shell's current directory.
