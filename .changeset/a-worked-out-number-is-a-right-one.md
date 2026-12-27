---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A formula the file holds no value for could be worked out wrongly without any error. The faults listed here are fixed, and where this reader cannot tell what a spreadsheet would show, the formula is now left without a value.

What was wrong: a formula that needed another such formula could read a cell from the wrong sheet; a range beside an operator, as in `SUMPRODUCT((A1:A3="y")*B1:B3)`, used only its first cell; `SUM` and `AVERAGE` added up past an error; text was compared with regard to case, the dotted and dotless `i` then counted as one letter, and an empty cell did not equal `""`; `SUMIF` with a list of criteria added up nothing; `ROW` and `COLUMN` over a range gave the first row or column only; a date written as `05.03.2024` was read month first; text functions saw the binary number, so `LEN(0.1+0.2)` was 19; `TEXT` rounded halves wrongly; `0^0` was 1; `COUNTIF` with `"*"` counted numbers; a criterion with many `*` could take minutes; and several functions (among them `EDATE`, `WORKDAY`, `ISOWEEKNUM`, `FLOOR`, `CEILING`, `ROUND` and names of up to three letters) gave a wrong result.

What you will see instead: `(not worked out)` for a formula this reader cannot answer, and for every formula that reads it. That includes:

- functions it no longer offers because it could not vouch for them, `SUBTOTAL`, `AGGREGATE`, `OFFSET`, `INDIRECT`, `SWITCH`, `MODE` and `PERCENTILE` among them;
- a name that stands for a constant or a formula, and a range used where one value is expected outside `SUMPRODUCT` or an array formula;
- what depends on the locale or the computer: a date in text that is not written year first, a `TEXT` format with a locale tag or letters of another language, the order of accented letters, and `CHAR` or `CODE` past 127.

Opening the file in a spreadsheet application still works them out. `SUMIFS`, `COUNTIFS` and their kin now show `#VALUE!`, as a spreadsheet does, for ranges of different shapes.

For SDK hosts: `SpreadsheetCell` has a new optional `notWorkedOut`. Such a cell has the value `null`, which does not mean it is empty.
