---
'@namzu/sdk': minor
---

Adds `rehomeProject({ home, from, to })` and `ProjectRehomeError`: when a project's folder is renamed or moved, this moves its records under `$NAMZU_HOME/projects/` to the slug of the new folder, rewrites `project.json` (same project id), and brings the session index up to date, undoing every step if one fails. It refuses while a session holds a live lease or the project has git worktrees. Nothing existing changes; call it only from a host that renames project folders.
