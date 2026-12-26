---
'@namzu/cli': minor
---

A reply copied in the terminal now keeps its headings, lists, tables and links when pasted into a document or a mail. On macOS and Windows `/copy` of the whole response, and a selection in the full-screen view that takes whole paragraphs, lists or tables of a reply, put an HTML form on the clipboard beside the text; a plain editor still gets the Markdown (for `/copy`) or the selected text. Code blocks, quotes and part of a paragraph are copied as text only, as are copies over SSH, on Linux and under WSL. A link whose address holds parentheses is now read whole, in the terminal and in the copy.
