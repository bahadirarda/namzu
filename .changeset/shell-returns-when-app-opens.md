---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A `bash` call that opens a program (`xdg-open`, `code .`, a command ending in `&`) now returns when the shell exits instead of waiting until the program closes or the time limit. The result says "Started; a program it launched is still running." and `data.leftRunning` is true; the program is not stopped. Nothing to change in callers. On WSL, `cmd.exe /c start` still holds the call, because the interop process does not exit until the program does, so the prompt now tells the model to open Windows programs with `powershell.exe -NoProfile -Command Start-Process <path>`.
