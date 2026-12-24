---
'@namzu/desktop': patch
---

The app no longer writes an error to its log when a read of a project's threads finds nothing to answer: while it is quitting, or in a conversation whose engine has no delegated work.
