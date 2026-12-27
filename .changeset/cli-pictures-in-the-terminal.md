---
'@namzu/cli': minor
---

In kitty and Ghostty, pictures are now seen in the terminal. An attached picture has a small preview above the message box until its chip is deleted, the message is sent or a list opens over the box. In the fullscreen view a small picture stands under a pasted attachment, under a generated image and under the line of a read that looked at one; a click makes it large and a second click small again. Set `NAMZU_IMAGE_THUMBNAILS=0` to turn this off. Other terminals, tmux, screen, zellij and sessions opened from the agents screen show the same text as before. Without the optional image library only PNG pictures are previewed.
