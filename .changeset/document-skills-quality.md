---
'@namzu/cli': patch
---

The built-in `document` skill no longer folds sheet names, titles or cell text to ASCII: only the file name is folded (`Satis_Raporu.xlsx`), and everything inside the file keeps its own letters in every script (a sheet is `Kapanış`, not `Kapanis`). It now writes new workbooks with xlsxwriter (Excel tables with a built-in style, formats, conditional formats, native charts, summary sheet, print setup), gives Word files set styles, banded tables, captions and page numbers, and reads the finished file back for sheet names and chart parts. The `pdf` skill gains layout and per-script font notes. Nothing for a caller to change.
