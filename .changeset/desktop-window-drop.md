---
'@namzu/desktop': patch
'@namzu/cli': patch
---

Files dragged over any part of the window are taken: the window blurs and dims, a frame and a "Drop files here" pill show, and the files attach to the open conversation, or the pill says why they cannot. A drop made while an earlier one is still being added now waits its turn instead of being ignored, so several pictures all attach. Pictures in the message box show as a row of large thumbnails that scrolls sideways.

Pictures are shrunk before they are sent (only when over 2000 px or 512,000 bytes), a message takes up to 20 pictures and 20 other files of up to 30 MB each, and the file chooser opens on "All Files". Sent pictures show as a grid of up to four per row and open large in a viewer with a "7 of 10" pager, Escape to close and the arrow keys to step.
