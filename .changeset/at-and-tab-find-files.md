---
'@namzu/cli': minor
---

`@` and Tab in the terminal find new files, folders and paths.

The list `@` offers is read again when it opens, so a file made a moment ago is there; it names folders too, and works outside a Git repository. After `@`, `~/`, `/`, `../` and `./` complete from the disk, and Tab goes into a folder. Tab also completes a path typed without `@`, and in a `!` line any word after the command.

A folder you mention goes with the message as the list of what it holds; a very large folder is listed in part and says so. A file or folder outside the working folder now goes too when you typed the `@` yourself and the path says it is outside; it used to be left as plain text. Text you pasted or brought back, or that a loop, a command or a launch argument wrote, reads nothing outside the folder, and neither does a link inside the folder that leads out of it; a line says so. With `permissions.outsideRoot: refuse`, only added folders count besides the working folder. `@/` alone in a sentence names nothing.

Tab never runs a `!` line: Enter does. Outside `!` lines, Tab on a word that already names a file or folder sends or queues as before. A file completed inside quotes closes them. On Windows, `C:\` and backslash paths complete, and in a `!` line the completed path is spelled for the shell that runs it (`/` for Git Bash). A `deny` rule for reading now applies to every `@` file, folder and path, not only to pictures and PDFs, and a refused or unreadable one is named in the transcript.
