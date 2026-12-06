---
'@namzu/sdk': minor
---

`read` renders a PDF's pages as pictures with the document Python (pypdfium2) when no `pdftoppm` is on PATH, so page pictures and scanned PDFs work on a computer with no poppler installed. `pdftoppm` is still used first when it is there, so `read` behaves exactly as before wherever poppler exists. Without poppler and without the document runtime the answer is the text layer plus one sentence that now also says page pictures need the Python that comes with the Namzu desktop app.
