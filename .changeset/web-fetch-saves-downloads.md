---
'@namzu/sdk': minor
---

`web_fetch` of a PDF, image, Office file or archive now saves the file, byte for byte and up to 100 MiB, in the session's tool-results folder and returns its path, so the `read` tool can open it; before, it refused with no file. A sign-in or error page served with a file's content type is shown as a page and nothing is saved. `WebFetchRequest` gains an optional `binary: { maxBytes }` and `WebFetchResult` gains optional `bytes` and `tooLarge`; a custom fetch provider that ignores them keeps the old refusal. Nothing changes for text pages.
