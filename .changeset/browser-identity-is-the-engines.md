---
'@namzu/desktop': patch
---

The built-in browser now tells sites it is the Chromium inside it, without the app's name or the shell's: some sites refused to sign a person in. The Chromium version is unchanged, and scripts, request headers, frames and workers all read the same string.
