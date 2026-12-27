---
"@namzu/desktop": patch
"@namzu/cli": patch
---

Deleting archived conversations in a batch leaves one that was restored after the question was asked, also when it was restored from a terminal, and says which ones it left; a restored one is back in the lists at once, and on macOS and Linux keeps the terminals open in its worktree. The engine checks this while it holds the conversation. A restart for an update or an engine switch now waits while a worktree is being made or restored and its setup command runs.
