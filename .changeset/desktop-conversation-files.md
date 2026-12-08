---
'@namzu/desktop': patch
---

A conversation with no project now lists its own files in the Files pane and opens them there (a spreadsheet as a grid), where it used to say "Files are shown for a project folder." Steps and commands call the conversation's own folder `scratch`, and the temporary folder that commands reach through the `NAMZU_SCRATCH` variable `temp`, instead of printing the long path, and a long suggestion in the message box stays on one line inside it with the side pane open or closed.
