---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Commit changes now lists every changed file in the project folder, with the ones the conversation edited ticked and the rest unticked. It works when the project is a subfolder of a repository, and a renamed file is committed with both its names, so the old one no longer stays behind. The box opens at once: a message left blank is written when you press Commit, from the ticked files only, and is no longer shown before the commit is made. File names are passed to Git literally, so a name like `[id].tsx` cannot pull in another file.

For a program that drives `namzu acp --desktop`: `namzu/project/commit-preview` no longer asks a model for a message (`messageSource` is always `plain`), and takes `others: true` to also list the folder's other changes. `namzu/project/commit` accepts an empty message together with `sessionId`.
