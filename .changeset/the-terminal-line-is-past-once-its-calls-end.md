---
"@namzu/cli": patch
---

The terminal's counted line of reads, searches and commands is in the present tense only while one of its calls runs. Once the last one ends it reads "Read", "Ran" and so on, and the moving mark goes, though later calls may still join it. Before, it kept saying "running 2 shell commands…" until text followed.

A command's row that says it runs in the background now says "Finished in the background", "Failed in the background" or "Stopped in the background" once it has ended. A reopened conversation says the same for a command that ended. A row already printed into the terminal's scrollback stays as it was.
