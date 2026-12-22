---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Replies and decisions read as they happened: no sentence is shown twice, Copy and Read aloud take the whole final answer, stopped and delegated replies keep their progress notes, a restored search stays ahead of the answer it led to, two shortened decisions no longer merge, a plan with no saved decision is not called approved, a very long saved question is clipped (in `@namzu/sdk` too, where question facts are read), and a file's chip no longer appears above the message that asked for it.
