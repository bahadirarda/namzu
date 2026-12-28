---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

A file written over now has a copy button for its new content in the opened step, live and after reopening. The SDK adds `writtenContent` and a `written` field on the first `tool_call` update of a `write` call, holding the whole content up to 64 KiB; longer content is left out rather than cut. A reopened conversation gives back up to 256 KiB of such content, the latest writes first.
