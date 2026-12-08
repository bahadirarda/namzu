---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

An approval for a command that is exactly one `sed -i` of plain `s/old/new/` commands over literal files now shows each file's changed lines as before and after, under the command, in the terminal box and on Desktop's approval card. The change is worked out in JavaScript from the file's text as it is now; `sed` is not run for it, and what runs and what is asked are unchanged. A command or file the reader does not fully understand (an address, a glob, a pipe, a pattern that cannot be translated exactly, a binary or oversized file) keeps the command line alone as before. `@namzu/sdk` adds `parseSedEdit`, `previewSedEdit`, `sedEditPreview` and the optional `sedEdit` field (`AcpSedEditPreview`) on a permission request's tool call; nothing existing changes, so a host that ignores the field behaves as before.
