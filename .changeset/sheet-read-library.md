---
'@namzu/cli': patch
'@namzu/sdk': minor
---

Spreadsheets open whichever program wrote them. `read` (the tool) and the document skill's `sheet.mjs read` now go through one shared reader (SheetJS Community Edition plus a formula engine) instead of two hand-written ones, so a workbook that puts an `x:` prefix on every element (as Microsoft's Open XML SDK does) no longer fails with "Cannot read properties of undefined (reading 'sheets')"; sheet names over 31 characters, `.xls` and `.ods` files read; a formula the file holds no value for is worked out and marked as computed instead of showing an empty cell; and a package that would unpack past its size caps is refused before it is read. `sheet.mjs set` now refuses, naming what would be lost, a workbook whose charts, pivot tables, custom data or macros a rewrite would drop. The SDK adds `readSpreadsheet` and its types as an additive export. Nothing to change in existing callers; `.xls` and `.ods` files that `read` used to refuse with a conversion hint now read.
