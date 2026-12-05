---
'@namzu/desktop': patch
---

Attaching several files at once works: a file that cannot be attached is named in a note and the others still go through, up to 20 files per message. Large pictures are scaled down instead of refused, and PDF, Word, PowerPoint, Excel and long or older-encoded text files can be attached; the model reads them from a copy saved in the project's `.namzu/attachments` folder.
