---
'@namzu/cli': minor
'@namzu/desktop': patch
---

Archiving or deleting a conversation now stops its development servers and goes on; before, a running server made Namzu refuse. Any other background command still refuses it, with the servers left running, and the automatic archive of idle conversations stops nothing. Choosing a worktree before the first message likewise stops a server you ran in the project's folder, instead of refusing the worktree.

On macOS and Linux each running server is also written down in Namzu's own folder (`~/.namzu/dev-servers`, the process numbers and start times of its process group). When a later Namzu starts and the one that wrote a note is gone (killed or crashed), it ends that group, so no server is left holding its port. It does so only where a noted process is still in the noted group with the same start time, and where the system cannot say, nothing is ended. Nothing is noted on Windows.
