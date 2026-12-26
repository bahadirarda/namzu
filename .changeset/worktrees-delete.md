---
'@namzu/cli': minor
'@namzu/desktop': patch
---

You can see and delete the worktrees Namzu made. In the app, Settings, Projects, Managed worktrees lists them for your open projects; deleting one first names every uncommitted and ignored file that goes with it. In the terminal, `namzu worktree remove <name>` deletes one and refuses while it holds uncommitted or ignored files, which `--force` deletes with it. A worktree something is working in or a terminal tab is open in, one locked in Git, and one that holds another Git repository (a submodule or a clone) are not deleted. Its branch and its conversations stay, and such a conversation offers to restore its worktree.
