---
'@namzu/sdk': patch
'@namzu/cli': patch
---

The working rules now tell the model three habits for git. It lets hooks and signing run and skips them (`--no-verify`, `--no-gpg-sign`) only when you ask, fixing the cause and making a new commit when a hook fails. It stages files by name instead of `git add -A` or `git add .` and leaves out files likely to hold secrets (`.env`, credential files, local settings files), but commits one if you ask and warns you. It passes a long commit message or pull request body through a quoted heredoc and avoids interactive `-i` commands. Nothing to change on your side; ask the model plainly if you want a hook skipped or a secret-looking file committed.
