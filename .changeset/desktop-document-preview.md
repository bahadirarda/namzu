---
'@namzu/desktop': patch
---

The Files pane now shows Word (.docx), spreadsheet (.xlsx), presentation (.pptx) and PDF files, and a Table view for CSV and TSV files, instead of saying the file is not text. They are drawn in a sandboxed page with no access to the network or to the app; a file that is too large, protected with a password or older than the preview can read gets a plain sentence and Show in folder. Nothing to change on upgrade.
