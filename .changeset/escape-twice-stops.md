---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

A live voice session with Full access now stops when the person presses Escape twice within a second. It is the same as the stop button. One Escape interrupts what the session was doing: commands still waiting are not sent and keys it was holding are let go, and the session goes on listening. Escape still reaches the app in front as usual. Only presses of the Escape key on the keyboard count, never one that Namzu or another program sends.

`SubprocessComputerUseHost` gains `liveEscapes(signal?)`, the number of Escape presses on the keyboard since its first call on macOS, or `undefined` where it cannot be read. It reads no window and sends nothing. The CLI answers it to the desktop as `namzu/computer/live-escapes`, only for the live screen it names.
