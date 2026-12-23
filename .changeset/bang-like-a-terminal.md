---
"@namzu/cli": major
---

In the terminal, your own `!` command behaves as it would in your shell.

- It has no time limit and is no longer stopped for printing a lot. Before, it was killed after 60 seconds or 80 KB. Its output appears while it runs; the screen and the conversation keep the end of long output, and the whole of it is in a file whose path is shown. `Esc` or `Ctrl+C` stops it; while a reply is also running, the first press stops the reply and the next one the command.
- It runs while a reply is being written, instead of waiting for the reply to end. One runs at a time: a second one stays in the message box. `!` commands are no longer queued.
- **Changed default:** `tui.respondToShellCommands` is now `false`. A finished command starts no reply by itself; the model reads the command and its output with your next message. To keep the old behaviour, set `"tui": { "respondToShellCommands": true }` or turn on "Reply to shell commands" in `/config`.
- A pasted line that starts with `!` is sent as text and no longer switches the box to shell mode. Type the `!` to run a command.

The output stays with the conversation the command was run in and goes to the model ahead of your next message there. A `!` command run before the first message saves the conversation, so `/resume` lists it, without asking the model anything.
