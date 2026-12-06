---
"@namzu/desktop": patch
---

The spreadsheet viewer in the Files pane now looks like a spreadsheet: sheet tabs along the bottom with their full names, a name box and a formula bar for the selected cell, column letters and row numbers, and the workbook's own fills, fonts, borders, number and date formats, merged cells, widths and frozen panes. A workbook written by the Open XML SDK (every element prefixed) opens instead of failing, a formula with no stored result shows its calculated value instead of an empty cell, and a large sheet no longer stops at 1,000 rows (the limit is 50,000 rows, 200 columns). Nothing to do on your side; the viewer stays read-only and "Save a copy" and "Open" are unchanged.
