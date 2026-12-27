---
'@namzu/desktop': patch
'@namzu/cli': minor
---

Asking for a worktree in a Desktop conversation now moves that conversation into one. In a trusted Git project's conversation that is not already in a worktree, the model has a `continue_in_worktree` tool for when you ask for a worktree or the project's instructions do. The reply ends, the app makes the same move as "Continue in a worktree", and the same request goes on there without a second message. When the move cannot be made, or the new copy's setup command fails, the reason is shown and nothing goes on by itself.
