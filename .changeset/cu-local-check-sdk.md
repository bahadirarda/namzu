---
'@namzu/sdk': minor
---

`computer_use` now checks its own clicks and sends lighter pictures.

After a click, double click, drag, scroll or key press whose result carries a new picture, the tool compares small grey thumbnails of the screen before and after. When nothing moved beyond noise it says "Nothing on the screen changed after this click." so the model learns it missed without asking for another look. The comparison ignores a blinking caret or a clock; it reports a ticked box, an opened menu or a typed character as a change. The score, its cost and whether the "before" picture was the one the model saw or a fresh capture go into the timing record (`checks`, new stage `local_check`). Turn it off with `localCheck: false`.

Pictures for the model default to JPEG at quality 80 when that is smaller than the PNG, and stay PNG when it is not (flat windows). The result data's `mimeType` and the image block's `mediaType` say which one was sent. A host that needs PNG always (a provider or a test that reads the bytes as PNG) passes `screenshotFormat: 'png'`, or a function returning it. New exports: `ScreenshotFormat`, `ComputerUseLocalCheck`.
