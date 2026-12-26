---
'@namzu/desktop': patch
---

Changes in a folder without Git now offers to create a repository. With nothing to list, it says what Git gives you and shows "Create git repository", which runs `git init` in that folder; the Git comparisons appear once it is done, and Git's own message is shown if it fails.
