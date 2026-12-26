---
'@namzu/sdk': major
---

A command is over when its own process is over. What it leaves running no longer holds the call or the background job.

- A foreground `bash` or `powershell` call, and `execHostShell`, now answers about 0.1 s after the shell exits, with the command's own exit code. Before, a program it left running could hold the call until it had been quiet for 1.5 s, or until the time limit, when the command was reported as timed out and the program was killed. The program now keeps running and what it prints from then on is read and dropped. The local sandbox answers at the same moment; before, it waited for the output to close.
- Changed default: a background job (`run_in_background`, or a command moved there) now ends when its command's process exits. Before, it stayed running until every process of its group had gone and its output had closed. A program the command left running lives on, and stopping the job or quitting no longer reaches it. To keep the old behaviour, have the command wait for what it starts (`server & wait`).
- Changed default: `bash` and `powershell` no longer refuse a long or chained leading `sleep` (`Start-Sleep`), and where there are background jobs a command that starts with one moves to the background at its time limit instead of being killed.
- A program left running that prints after the host process has exited gets a broken pipe. Redirect its output to a file if it has to outlive the host.
- A command moved to the background before it printed anything now says that it has no output yet.
- The local sandbox closes a command's standard input, so a command that reads it gets end of file instead of waiting for the time limit.
- The end of a call that ran beside the reply is now reported while the provider is quiet and while a tool review is being answered, not with the next piece of the reply or the answer.
