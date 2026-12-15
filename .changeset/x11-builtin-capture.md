---
'@namzu/computer-use': minor
---

On Linux with an X11 display, computer use no longer needs the `maim` program to take screenshots. The driver now reads the screen over the X protocol itself (honouring `DISPLAY` and `XAUTHORITY`) and uses `maim` only when you ask for it. `xdotool` is still needed for mouse and keyboard input.
