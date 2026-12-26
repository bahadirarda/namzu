---
'@namzu/desktop': patch
---

A new conversation in a Git project can work in a Git worktree of its own. Switch "Worktree" on beside the branch under the message box and, if it should not start from the branch checked out, pick another; picking one switches nothing in the project folder. The first message makes the worktree, and when it cannot be made nothing is sent and the message stays in the box. That conversation's files, changes, branch, pull request, @ mentions and terminals are then the worktree's, its header and row show that it has one, and a worktree that was removed can be restored. The switch is remembered per project.

Also fixed: a conversation whose engine restarted before its first message can be archived and deleted again, and the file tree of a worktree leaves out what the repository's `info/exclude` names.
