---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Reopened conversations read as they happened: no sentence is shown twice, stopped and delegated replies keep their progress notes, and searches and decisions stay in their places. Copy and Read aloud take the whole final answer. A plan with no saved decision is not called approved, a very long saved question is shortened (also by `admitToolFacts` in `@namzu/sdk`), and a file's chip no longer appears above the message that asked for it.
