---
"@namzu/cli": minor
---

The permission box in the terminal now says why it asks about a command, in one muted line, when the agent knows the cause (a command built from another command's output, a program it cannot read, `sudo`, a download piped into a shell, a hook that asked, `cd` joined to `git`). When no cause is known the box looks as before. The agent protocol carries the sentence to Desktop as `askReason` on each permission call. Nothing to change on your side.
