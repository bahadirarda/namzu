---
"@namzu/computer-use": minor
"@namzu/sdk": patch
"@namzu/cli": patch
---

Computer use no longer acts in the window the person is working in: a press, value or posted click for a window where they typed in the last 1.5 s waits up to 15 s, then is not sent and answers "Not sent: the user is using <app>", and the run pauses until they have been still for 2 s (or, in Desktop and the terminal, until their next message). Added `foreground.onPause`, `foreground.resumeOnNewTurn`, `SubprocessComputerUseHost.resume()` and `.paused`, the `FOREGROUND_DEFAULT_TIMING.focusQuietMs` key, and the `PauseState`, `pausedLine` and `RESUMED_LINE` exports. The tool also refuses text and keys for a remote-desktop window and for a password field in any program. Nothing for a caller to change; set `onPause` to show the line.
