---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

On Windows, a reply no longer fails with "EPERM: operation not permitted, rename" when an antivirus scan, the search indexer or a sync client briefly holds a Namzu file. The SDK adds `renameResilient` and `renameResilientSync` (and `RENAME_BUDGET_MS`), which retry a held rename with a growing pause (up to 10 s async, under a second synchronously), then throw the original error and remove the temporary file; its own atomic writes use them. A session lease renewal that fails is kept and retried instead of ending the turn; only another process taking the session stops it. The CLI and Desktop saves (settings, credentials, conversations, checkpoints and others) use the same helper. Nothing to change for callers.
