---
"@namzu/desktop": patch
---

A live voice session no longer ends or waits forever because of something the voice service sends.

- A command the app does not know, a repeated command, a cancellation of one already answered, or text that is too long or does not match what streamed now costs at most that command. Typing may be up to 8187 bytes (it was 4096 characters).
- A request for a tool is answered at once: the app offers none.
- A closer look at the screen is answered when the service confirms it has the sharper picture, or as timed out after 3 seconds.
- While the service checks an action for safety, the bar says so. A blocked action shows the reason the service gave. Nothing lets a blocked action run.
- When you use your Mac during a task, the model is told whether it was the keyboard, a click or wheel, or also the pointer.
