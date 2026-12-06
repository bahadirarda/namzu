---
"@namzu/sdk": minor
---

`read` on a PDF no longer needs poppler for text. The page count and the text of the pages are now read in JavaScript with `pdfjs-dist` (a new dependency; it needs Node 22.13 or later and is loaded only when a PDF is read, so older Node still loads the kernel and falls back to `pdfinfo` and `pdftotext` when they exist). A computer with no PDF tool now gets the text of the requested pages, with table rows kept on one line, and one sentence saying page pictures are not available; a scanned PDF with no text layer still asks for `pdftoppm`. Nothing to change for callers; pictures of pages are returned exactly as before when `pdftoppm` is present.
