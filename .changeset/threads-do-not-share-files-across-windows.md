---
'@namzu/cli': patch
'@namzu/desktop': patch
---

Two windows open on one folder no longer let two threads work on the same files: one that starts while another claims them waits, or takes its own worktree in a Git folder, and writing to a finished thread sees what the other window started.
