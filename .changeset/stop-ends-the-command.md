---
"@namzu/sdk": major
"@namzu/cli": major
"@namzu/desktop": patch
---

**What breaks:** stopping a reply now ends the `bash` or `powershell` command it was running. Before, an interrupt (`Esc`, `Ctrl+C`, `SIGINT` to a headless run) moved that command to a background job and it kept running.

**To keep a long command alive:** start it with `run_in_background`, or move it to the background while it runs (`Ctrl+B` in the terminal, `foreground.background()` in the SDK). In the SDK, your own `execHostShell` calls can still pass `adoptOnInterrupt: true`; the two built-in tools no longer set it and have no option to turn it back on. A command that passes its time limit is still moved to the background.

In the terminal, one `Esc` now stops the running reply or `!` command:

- Waiting messages come back into the message box, ahead of anything typed there, and nothing is sent by itself. Before, the first `Esc` only took them back while the reply went on, and a message the reply had not read started the next one.
- Waiting commands stay in the list, held. So does every waiting message when the box holds a `/` or `!` line.
- A command the reply had moved to the background so that your message could reach the model is stopped too.

Send now is not a stop, in the terminal (`ctrl+x ctrl+s`) or in Desktop: the reply ends so your message can go first, and a command it was running carries on as a background job. In Desktop this is new, Send now used to end that command; it needs an engine of this version or later. With an older engine, where sending would still end the command, the button says "Stop command and send now". In the SDK this is `new TurnCancelled('user', { keepCommands: true })` as the abort reason, and `keepCommands: true` in the parameters of ACP `session/cancel`.
