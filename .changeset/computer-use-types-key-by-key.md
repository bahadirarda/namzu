---
'@namzu/computer-use': patch
---

On macOS, text a computer-use task types now goes out one key per character, with the key code and
modifiers the selected keyboard layout has for it, so apps that wait for real key presses receive
it. A tab is a press of Tab. A line break typed into a window is Shift+Return, so a chat box takes
a new line and does not send. A character the layout has no key for is sent as text, as before.
