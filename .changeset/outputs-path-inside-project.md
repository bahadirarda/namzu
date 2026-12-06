---
'@namzu/desktop': patch
---

Opening a made file from Outputs no longer says "That path is not inside this project" when the file is inside the project under another spelling (drive-letter case, slashes, a `\\?\` prefix, `/mnt/c/...`, a linked folder). A file outside the folder that the conversation made or handed over opens read-only.
