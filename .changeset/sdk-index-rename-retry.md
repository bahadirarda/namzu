---
"@namzu/sdk": patch
---

Rebuilding the session index on Windows asks again for up to two seconds when the old index file is held for a moment (an antivirus scan, another Namzu process) instead of failing the rename with `EPERM` or `EBUSY`. A real permission problem still fails with the original error. Nothing for you to change.
