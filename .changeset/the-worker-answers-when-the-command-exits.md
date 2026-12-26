---
'@namzu/sandbox': patch
---

The container worker now answers when a command exits while a program it left behind still holds the output, where that program is allowed to live on: after a successful command under the `computer-lifetime` exit policy, or when the program started a session of its own. Before, the call waited for its time limit, failed with an unknown outcome and the worker retired. Under the default `strict` policy nothing changes for a program left in the command's process group: it may not outlive the command, and the worker retires.
