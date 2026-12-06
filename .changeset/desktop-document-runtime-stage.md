---
'@namzu/desktop': patch
---

The installer carries its own Python 3.12 with the document libraries (openpyxl, python-docx, python-pptx, pypdf, pdfplumber, reportlab, pandas, numpy and others) under resources/runtime/python, so making a Word, Excel, PowerPoint or PDF file needs no Python on the machine. The installer is about 145 MB larger unpacked. Nothing to do on your side.
