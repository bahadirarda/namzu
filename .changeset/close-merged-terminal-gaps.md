---
"@namzu/cli": patch
"@namzu/desktop": patch
---

Fixes for the terminal, one-shot runs and Desktop voice:

- A computer-use question that appears on its own (turn computer use on, use the screen, click in a browser window, send screenshots to another provider) now starts on the refusing option. A number only moves to a row, and keys pressed as the card appears grant nothing.
- Signing in or out no longer sends the messages you stopped with Ctrl+C.
- A queued command waits while a question is on screen, instead of starting behind it and leaving the terminal unable to answer either.
- When a reply fails before anything is recorded, such as after a sign-in was removed, your `!` command output is kept and your message goes back in the box.
- `/resume` now runs a conversation on the account it last used, as `--resume` does, so signing in records the change.
- `namzu exec --continue` and `--resume` send the waiting `!` output with the first message.
- A new Desktop voice call uses the ChatGPT sign-in as it is now, not the one found when the app started.
