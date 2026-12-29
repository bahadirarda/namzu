---
'@namzu/desktop': patch
---

Showing a new conversation in a Git project no longer reads every branch and walks the whole work tree for changed files. The Worktree switch needs only to know that there is a commit, which takes one `git` call. The list is read when the branch menu opens, as before.
