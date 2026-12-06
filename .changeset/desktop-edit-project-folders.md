---
"@namzu/desktop": patch
"@namzu/cli": minor
---

Desktop gains an Edit project dialog: a project can carry several source folders, and the engine can read and edit the extra ones in new conversations. The desktop host now answers `namzu/project/folders` (new, optional; an older Desktop never calls it and an older engine that lacks it is simply not told about the extra folders) and passes the folders it is given to each new conversation as additional directories, after checking each is an absolute path to an existing folder; nothing changes for the terminal or `exec`, and no existing method, flag or default changed.
