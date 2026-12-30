---
'@namzu/cli': patch
---

A `!` command typed while a reply is running now waits for the reply to end, listed with the other waiting lines, and then runs in the order you typed it: several `!` commands, slash commands and queued messages run one at a time. Before, it ran beside the reply. While only `!` commands wait, Up brings the last one back to the box as a shell command. With no reply running, `!` works as it did.

`/add dir` without a path lists the added folders at once instead of waiting for the reply.

A `/review` that waited for a reply is now sent before the messages queued after it, also when you choose Custom and write its instructions first.

Commands and `!` lines that are still waiting when you leave or end a conversation are not run. Namzu now says how many, when you leave for another conversation and when you open this one again; only your messages are kept.
