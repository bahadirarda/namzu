---
'@namzu/cli': patch
---

The branch name under the message box, in the session panel and in the terminal footer is now read from the repository's `HEAD` file instead of starting `git` for it each time. On a default branch the line under the box starts no process at all. `git` is still asked whenever the file does not say the branch plainly, for example on a detached `HEAD`. A folder `git` refuses to work in because another account owns it still shows no branch in the session panel. Under the message box it shows none either, except `main` or `master`, which are named from the file without asking `git`.
