---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, live Computer Use can now prepare an unsent draft in a visible editor even when the app draws its own text. The editor must expose a verifiable insertion point. You can review the exact text before it is entered. Changes to the target or focus cancel the insertion.

Computer Use callers can check the optional `review` flag on the focus result and provide the owning `app` with a stamped draft request. Existing callers can keep using the same interface.
