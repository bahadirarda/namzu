---
'@namzu/sdk': minor
---

On Windows the `bash` tool now also runs lines in the `usr\bin\sh.exe` of a Git that has no `bash.exe` (MinGit, the portable Git Namzu Desktop carries), and finds `bash.exe` under `usr\bin` too. Before, a PC with only that Git fell back to cmd.exe with an approval per line. New export `findGitSh(probe)`; `findCommandShell` returns `{ dialect: 'sh', source: 'sh', windows: true }` for it, so permission rules read the line as POSIX sh, not bash. Nothing to change for a caller: a machine with Git for Windows still gets its `bin\bash.exe` first.
