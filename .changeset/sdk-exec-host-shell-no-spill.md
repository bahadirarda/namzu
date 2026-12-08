---
'@namzu/sdk': minor
'@namzu/cli': patch
---

`execHostShell` takes `spill?: boolean` (default `true`). `false` keeps the old limit: a stream past `maxBuffer` stops the command with `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` and nothing is written to a file. A scheduled job's gate and script and the terminal's `!` line pass `false`, so a gate that prints more than 10 MB is again skipped as ended instead of running on and leaving a file in the system temp folder. A host that calls `execHostShell` and wants the stop keeps it by passing `spill: false`.
