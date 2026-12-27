---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Asked to check a formula in a sheet, Namzu is told to calculate it rather than to drive a spreadsheet application, unless you ask for the application. The `read` tool says that it works out formulas the file holds no value for.

Two faults in that calculation are fixed: `INDEX` over another sheet read the cell from the formula's own sheet, and a formula over a whole column or row, such as `=SUM(B:B)`, did not finish.

A worked-out value also treats empty cells as a spreadsheet does in more places. `COUNTBLANK`, `COUNTIF` and `COUNTIFS` count the empty cells of a whole column or row to the end of the sheet, and `COUNTIF` and `COUNTIFS` count one only when the criterion takes an empty cell. `MEDIAN`, `SMALL`, `AVERAGEIFS`, `MINIFS`, `MAXIFS` and some other statistical functions no longer read an empty cell as 0.
