---
'@namzu/cli': minor
---

Code in a file change is now drawn in syntax colour, by the file's extension, with the same colours as a code block in a reply: in the transcript, the full-screen view, `/diff` and the permission card of an edit or a write. A comment or a string that runs over several lines keeps its colour. The add and remove backgrounds and the word marks stay; on a terminal whose diff backgrounds are its own named colours (no 24-bit colour, and the ANSI themes), added and removed rows stay as before and unchanged lines take the colour. A file of a type with no grammar, a refused change, `NO_COLOR` and `tui.syntaxHighlight: false` look as before.
