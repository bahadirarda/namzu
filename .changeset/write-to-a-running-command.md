---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

The model can now type into a command that is running or asking something. A command started with `tty: true` runs in a real terminal and keeps running as a background job while it waits, and the new `write_stdin` tool sends it text (a generator's answer, a line for a REPL, Ctrl-C) and reads what comes back. The job is listed, stopped and ended at exit like any other background job. Writing is asked about like a command in the default permission mode; a passive read is not. While the terminal hides a typed line, which is how `sudo`, `ssh`, `getpass` and `read -s` ask for a password, nothing is written. A program that reads whole lines is sent one line at a time. A prompt that reads single keys cannot be told apart from a REPL: the model is told never to answer a password, and in the default mode you see every write before it is sent.

This is offered on macOS and Linux, outside a sandbox. Without `node-pty` the terminal option says it could not open one and commands keep running as before.

A rule that allows a `write_stdin` input must cover all of it, and no "don't ask again" rule is offered for typed input.

SDK: new exports `TerminalBashTool`, `WriteStdinTool`, `JobInputRefusedError` and the `TerminalCommand` types; `BackgroundJobRegistry` takes an optional `ptyLoader`; `PtyProcess` may report `pid` and `ptsName`; `BackgroundJobRegistryRef` has the optional `openTerminal`, `writeInput` and `readUnread`. Nothing changes for a host that does not pass `ptyLoader` and add the two tools.
