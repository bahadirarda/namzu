---
'@namzu/desktop': patch
'@namzu/sdk': patch
'@namzu/cli': patch
---

Files dragged over any part of the window are taken: the window blurs and dims, a frame and a "Drop files here" pill show, and the files attach to the open conversation, or the pill says why they cannot. A drop made while an earlier one is still being added now waits its turn instead of being ignored, so several pictures all attach. Pictures in the message box show as a row of large thumbnails that scrolls sideways.

Pictures are shrunk before they are sent (only when over 2000 px or 512,000 bytes), a message takes up to 20 pictures and 20 other files of up to 30 MB each, and the file chooser opens on "All Files". Sent pictures show as a grid of up to four per row and open large in a viewer with a "7 of 10" pager, Escape to close and the arrow keys to step. `@namzu/sdk`: the prompt over the agent protocol takes up to 40 attachments of 12 MiB each and 64 MiB together (it stopped at 8 files and 3 MiB), the default per-request picture budget rises from 24 MiB to 64 MiB (a host that wants the old value sets `maxRequestRichContentBytes: 24 * 1024 * 1024`), and a picture left out of a request only for its size is reported to the person through a `capability_warning` with `contentSource: 'media-budget'`.
