---
'@namzu/sdk': patch
'@namzu/cli': patch
---

Fix every conversation on a strict-tool provider failing with 400 "Schema is too complex". The strict tools of one request share a limit of 24 optional parameters, and the question tool's typed fields took the set over it. The question tool is no longer sent as strict (its shape is still checked when it runs), and the strict set of each request is now trimmed to fit the limit instead of being rejected. Nothing to change on your side.
