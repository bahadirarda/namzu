---
"@namzu/cli": minor
"@namzu/desktop": patch
---

A thread that worked in a Git worktree of its own can be found again. Its record in
`threads.json` keeps the worktree and branch (up to 8), and the desktop app shows the
branch on the thread's card and, in the thread's panel, the files that changed, whether
they are committed and already merged, and the command that brings them in. Nothing is
merged or removed for you. A thread that is resumed in a new worktree is now told where
its earlier work is, instead of only that its changes are still in the files.

For hosts of the engine: `namzu/agents/list` thread rows may carry `branch`, and
`namzu/agents/read` may carry `copies`. Both are optional.
