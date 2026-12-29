---
'@namzu/computer-use': patch
'@namzu/desktop': patch
---

On Linux with the accessibility service, Computer Use no longer types or presses into a password field on a screen picture either: before a key or a press, the focused control and the control under the pointer are read, and a password field is answered "not delivered". Where the service does not answer, nothing is sent. A program that does not speak to the service is not protected: where no window reports being in front, input is sent as before. In a window too large to read to its end, the window is asked what is at the point, and where it cannot say, or does not say where it is, nothing is pressed; text is typed there only when the control with the keyboard was read. Under Wayland, where a window does not say where it is, a press is also held back while the window in front shows a password field; its other controls can still be used by ref. Without the accessibility service nothing changes.
