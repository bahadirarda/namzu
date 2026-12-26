---
'@namzu/sdk': minor
---

`LocalSandboxProvider` takes a new option, `linkedWorktreesOf`: the Git directory of a repository whose linked worktree a sandbox may work in. With it, a sandboxed `git add`, `commit`, `switch` or `stash` in that worktree works; the repository's configuration and hooks, and the files that say where a worktree's Git directory is, stay unwritable, as do the main folder's files and which branch it has checked out. Branches and other refs are shared by all of a repository's worktrees and can be changed from there, as with Git itself. It applies only to a folder that the repository itself records as one of its linked worktrees. Without the option nothing changes.
