---
'@namzu/desktop': patch
---

Type `!` into an empty message box to run a shell command in the conversation's folder, as in the terminal. The command and its output stand in the conversation and are sent to the model, which answers. Stop ends a command that is still running, also one run while a reply is being written: no reply starts for it, and what it printed waits in the list above the box. A command line takes only what you typed: quoted passages and files stay for your next message. It stays a command line over a restart, and with the Worktree switch on it runs in the worktree. A pasted or recalled line that starts with `!` is still an ordinary message.
