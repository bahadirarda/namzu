---
"@namzu/sdk": major
"@namzu/cli": major
"@namzu/desktop": patch
---

Stopping a reply now ends the shell command it was running. Before, `bash` and `powershell` moved that command to a background job and it kept running. To keep a long command alive, start it with `run_in_background`, or move it there while it runs (`Ctrl+B` in the terminal, `foreground.background()` in the SDK). A command that passes its time limit is still moved to the background. In the SDK, `execHostShell` still takes `adoptOnInterrupt: true` for your own calls; the two built-in tools no longer set it and have no option to turn it back on.

In the terminal, one `Esc` now stops the running reply or `!` command:

- Waiting messages come back into the message box, ahead of anything typed there, and nothing is sent by itself. Before, the first `Esc` only took them back while the reply went on, and a message the reply had not read started the next one.
- Waiting commands stay in the list, held. So does every waiting message when the box holds a `/` or `!` line.
- A command the reply had moved to the background so that your message could reach the model is stopped too.
