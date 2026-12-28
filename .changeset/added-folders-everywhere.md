---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Folders added to a project now appear in Files, "@", Changes and Commit.

In Desktop, each added folder is listed at the top of the Files tree under its own path, and its files can be opened, edited, added to a message and named with "@". When a project has more than one repository, the Changes scope menu gets a "Repository" choice; the chosen one can be staged, compared and committed, one commit per repository. A project whose own folder is not a repository now shows the changes of an added folder that is.

For hosts that embed the CLI engine: the `namzu/project/changes`, `diff`, `index-changes`, `index-diff`, `change`, `blame`, `commit-preview`, `commit` and `push` methods take an optional `folder`, which must be one of the folders sent with `namzu/project/folders`, and `namzu/project/repositories` lists the repositories among them. A folder given to a trusted project this way can be committed in, and its Git hooks run as they would for the project's own folder.
