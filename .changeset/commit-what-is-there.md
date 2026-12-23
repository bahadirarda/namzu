---
'@namzu/cli': major
'@namzu/desktop': patch
---

**What breaks for a program that drives `namzu acp --desktop`:** `namzu/project/commit-preview` no longer asks a model for a commit message (`messageSource` is always `plain`). To get a written one, send `namzu/project/commit` with an empty message and `sessionId`.

Commit changes now lists the changed files of the project folder, with the ones the conversation edited ticked and the rest unticked. Not offered: local settings files, files that look like they hold secrets, a file staged for removal but kept in the folder, and names that could not be committed back. Each of the two lists, and one commit, holds up to 200 files. It works when the project is a subfolder of a repository, and a renamed file is committed with both its names, so the old one no longer stays behind. The box opens at once: a message left blank is written when you press Commit, from the ticked files only, and is no longer shown before the commit is made. File names are passed to Git literally, so a name like `[id].tsx` cannot pull in another file.

Commit changes refuses when the branch or its last commit changed while the box was open, when a file became part of a rename, when a ticked name overlaps a staged one (before anything is sent to the model), and when another file has taken a ticked rename's old name without being ticked. It offers no commit while files have conflicts, and takes new files out of the index again when a hook refuses. The box has a Check again button and shows the end of a long hook report.

`namzu/project/commit-preview` also takes `others: true` to list the folder's other changes, and returns `head` and `keptUntracked`; `namzu/project/commit` accepts `head`.
