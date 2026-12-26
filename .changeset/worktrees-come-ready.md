---
'@namzu/cli': major
'@namzu/desktop': patch
---

A new worktree now comes ready to work.

Changed default: a worktree that starts where your checkout is (not another branch, and not with `worktrees.baseRef: "default"`) now gets a copy of your uncommitted changes. They also stay where they are. Before, a new worktree started clean. To get a clean one, set `worktrees.baseRef` to `default`, start from another branch, or commit or stash first.

Also new:

- Untracked files that `.worktreeinclude` names (gitignore syntax), and the untracked `.mcp.json`, `AGENTS.md`, `AGENTS.local.md`, `CLAUDE.md` and `CLAUDE.local.md` of the main checkout, are copied into it. Nothing is overwritten.
- `worktrees.setupCommand` runs in each new or restored worktree, at the project's folder, for up to ten minutes. In a project's own settings file it runs only after you approve it (`namzu hooks approve`, or Project settings in the app, which saves it to `.namzu/settings.local.json`). If it fails, the desktop app keeps your message in the box and shows what the command said; sending again goes on without it.
- Copies that were only given to a worktree, and still match the file they were copied from, do not count as your work when Namzu decides whether it can be removed.
