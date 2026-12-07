---
'@namzu/sdk': patch
---

A command with a relative glob (`mv -n -- *.txt txt/`) in a Windows folder is no longer refused as reaching outside the working directory ("Blocked: C:\"). The path check now cuts a glob at the last `/` or `\` before the glob character; nothing changes for callers.
