---
'@namzu/sdk': minor
---

`read` now opens more kinds of file. A PDF returns the text of the requested pages (when `pdftotext` is installed) before their page pictures, so a model that cannot see images, or a wire that cannot carry them, can still read it; a PDF with no text layer is announced as scanned. Word, Excel, PowerPoint and OpenDocument files (`.docx`, `.xlsx`, `.pptx`, `.odt` and their macro-enabled forms) come back as text, one sheet or slide at a time, with no Python needed. A JPEG or WebP larger than the standard vision size is passed on as it is when it is under 3.75 MB and 8000 pixels (it used to be refused), and a GIF is read as its first frame. An archive, executable or HEIC file is named with the command that lists or converts it.

Fixed: a picture of about 3 MB or more failed with "Maximum call stack size exceeded" in `read` and `view_image`. Nothing for a caller to change; a caller that matched the old "JPEG/WebP decoding and resizing are unavailable" or Python-extractor messages should match the new text.
