---
"@namzu/cli": minor
---

Asking for a Word, Excel or PowerPoint file now produces a real `.docx`, `.xlsx` or `.pptx` in the project folder, made on the machine with nothing to install; before, the `document` skill said the machine could not make them. The package ships three small helpers (`dist/office/word.mjs`, `sheet.mjs`, `slides.mjs`) that make, read, check and edit these files, and a later request changes the same file. Loading a skill is no longer asked about. Nothing to change on your side.
