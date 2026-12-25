---
"@namzu/cli": patch
---

A long conversation opens in the terminal much sooner. Nothing about it changes: the same rows, in the same order, and the model is sent the same history.

- Fullscreen lays out the end first. The rest follows a moment later, or at once when you scroll, search or click. The log is also read fewer times on the way in.
- With `tui.fullscreen` off, the start no longer draws every row of the conversation before printing it, so the box takes input sooner. `/resume` shows the end first and prints the history above it.

Measured on one Mac with a conversation of 400 turns (3.4 MB), with `namzu resume <id>`: in fullscreen the end was on screen after about 0.8 s instead of 1.1 s, and the start was done after 1.0 s instead of 1.4 s. With fullscreen off, the start was done and the history printed after about 2.8 s instead of 5.3 s.
