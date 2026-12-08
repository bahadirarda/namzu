---
'@namzu/sdk': patch
---

The bash tool now says so when `git rebase -i` ran with the default list because there is no editor, and when `git add -p`, `git commit -p`, `git checkout -p`, `git reset -p` or `git stash -p` got no answers at a prompt. Before, those results read as plain success. The command still runs as written; a result line says what to do instead (set `GIT_SEQUENCE_EDITOR`, or stage by path).
