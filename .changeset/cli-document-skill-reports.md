---
'@namzu/cli': patch
---

The built-in `document` skill now tells the model how to lay out spreadsheet reports: a report that lists a subset (the products to reorder) is a new sheet with only those rows, a title, a line stating the rule and a total, not a filtered copy of the whole table; related pivots go on one sheet per subject and charts in a grid under a title; columns are as wide as their formatted values; the finished workbook is read back as a reader sees it; and a file is re-read before a total from it is stated. No setting or command changes.
