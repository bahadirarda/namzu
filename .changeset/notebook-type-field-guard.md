---
'@namzu/sdk': patch
---

`edit` and `write` now refuse a notebook body that leaves a cell with a field its type forbids. Changing a `markdown` or `raw` cell to `code` while it keeps `attachments`, or a `code` cell to `markdown` or `raw` while it keeps `outputs` or `execution_count`, is refused with the reason and leaves the file unchanged, instead of writing a notebook that notebook programs then refuse to open.
