---
'@namzu/cli': minor
---

The built-in `document` and `pdf` skills now teach `python` with the document runtime's standard libraries (openpyxl, xlsxwriter, python-docx, python-pptx, pypdf, pdfplumber, pypdfium2, reportlab) instead of the Namzu-made Word, Excel and PowerPoint helpers and the tool-probe step. Created files are named after their content in the person's language, ASCII-folded (`Satis_Raporu.xlsx`), never a generic name, never overwriting. The `word.mjs`, `sheet.mjs` and `slides.mjs` helpers are deprecated: they still work in this release, print a deprecation notice on stderr, and will be removed in the next major release. If you call them from your own scripts, move to python-docx, openpyxl or python-pptx before then.
