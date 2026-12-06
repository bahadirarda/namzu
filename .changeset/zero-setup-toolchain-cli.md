---
'@namzu/cli': minor
---

On a Windows PC with no git, `namzu plugins add` (any git address) and managed worktrees fetch a portable Git once into `~/.namzu/toolchain/git`, with one line saying so, instead of failing with "Git is needed". Nothing changes where git is installed. The one-time download is about 50 MB from GitHub's Git for Windows release, checked against a pinned SHA-256.
