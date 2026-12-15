---
'@namzu/sdk': minor
---

`computer_use` now checks its own clicks and can send lighter pictures.

After a click, double click, drag or scroll whose result carries a new picture, the tool compares the screen before and after: a small grey thumbnail of the whole screen, and a full-resolution area of about 160x100 pixels around where the action landed, so one small glyph drawn by a click on a 4K display counts as a change while a blinking caret or a clock does not. A "before" picture framed at another size than the "after" is never compared. Key presses are never checked. A window drag that moved the window counts as a change too. When nothing moved, a click or drag says "Nothing on the screen changed after this click. It may have missed its target..."; a scroll only says "The screen did not change.". The score, its cost and whether the "before" picture was the one the model saw or a fresh capture go into the timing record (`checks`, new stage `local_check`). Turn it off with `localCheck: false`.

New option `screenshotFormat` (`'png'` or `'jpeg'`, or a function returning one). The default stays `'png'`, so nothing changes for a host that does not pass it. A host that passes `'jpeg'` gets a JPEG at quality 80 when the PNG is over about 150 KB, has no real alpha channel and the JPEG is smaller; every other picture stays PNG. The result data's `mimeType` and the image block's `mediaType` say which one was sent; the picture handed to `onObservation` follows it, so `ComputerUseObservation.mimeType` is now `'image/png' | 'image/jpeg'`, and the context estimate for a JPEG screenshot is read from its own size like a PNG's. New exports: `ScreenshotFormat`, `ComputerUseLocalCheck`.
