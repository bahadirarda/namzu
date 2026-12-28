---
'@namzu/sdk': patch
---

On macOS, Stop and a command's time limit now also end a program the command started in a session of its own, confined commands included. A program an earlier command left running with `&` stays, and so does an application the command opened. One case can still be missed: a program of the system itself whose parent had already ended, because macOS shows nothing that ties it to the command.

Stopping a background job or a command in a terminal now also forces a program that ignored the request to end, after its three seconds of grace, even when the program had closed its output.
