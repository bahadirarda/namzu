---
'@namzu/desktop': patch
---

The installer carries the computer use driver (cua-driver 0.73.1, the same pinned build the engine downloads), so computer use on Windows works the first time and offline. The command tool on a PC without Git for Windows runs lines in the portable Git's own shell instead of asking for approval per cmd.exe line. Settings ▸ Desktop app ▸ Programs Namzu works with lists each program the app carries (Node.js and npm, Git, Command shell, Windows helper, Computer use driver) as Installed or Missing (read from the files, nothing is started), with a reason when missing. A build that lost any of them fails at packaging, and the install smoke starts each one with nothing but System32 on PATH.
