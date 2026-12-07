---
"@namzu/cli": patch
---

The `document` skill no longer lets a pivot request end as pasted constants. It tells the model that `xlsxwriter` and `openpyxl` cannot create a PivotTable, to build each pivot-style summary from `SUMIFS`, `COUNTIFS` or `AVERAGEIFS` formulas over the data table (with the computed value stored), to say plainly that the result is a formula summary and not a PivotTable, and to read the file back and check that the summary range holds formulas and no constants. Nothing for you to change.
