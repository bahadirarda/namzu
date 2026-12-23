---
"@namzu/cli": major
---

**What breaks:** in the terminal, a finished `!` command no longer starts a reply by itself: `tui.respondToShellCommands` is now `false`, and the model reads the command and its output with your next message. A `!` command also has no time limit any more, and `!` commands are no longer queued.

**To keep replies to finished commands:** set `tui.respondToShellCommands` to `true` in your config, or turn on "Reply to shell commands" in `/config`. The time limit cannot be restored; `Esc` or `Ctrl+C` stops a command (while a reply is also running, the first press stops the reply and the next one the command).

Your own `!` command now behaves as it would in your shell:

- It is no longer killed after 60 seconds or 80 KB of output. Its output appears while it runs; the screen and the conversation keep the end of long output, and the whole of it is in a file whose path is shown.
- It runs while a reply is being written. One runs at a time: a second one stays in the message box.
- A pasted line that starts with `!` is sent as text and no longer switches the box to shell mode. Type the `!` to run a command.
- The output stays with the conversation the command was run in and goes to the model ahead of your next message there. A message sent during a reply takes the output that had finished when you sent it. A `!` command run before the first message saves the conversation, so `/resume` lists it, without asking the model anything. If the conversation was continued without that output, by an older version for example, Namzu says so, keeps it in the conversation's folder and does not attach it to a later message.
