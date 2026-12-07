---
'@namzu/computer-use': minor
'@namzu/sdk': minor
---

Windows with no accessibility tree (a canvas, a remote desktop, a game) can now be read by their text. When the host can read text, `screenshot {window_id, marks: true}` returns the window with each run of text boxed and numbered and lists the centre of each to click; the click is an ordinary window click, delivered in the background first. The text is read on the machine (Windows.Media.Ocr through the native helper's new `ocr` op, Apple Vision on macOS, `tesseract` only where it is already installed) and nothing is sent anywhere. New, additive: `ComputerUseCapabilities.ocrMarks`, `WindowMark`, `WindowCaptureOptions`, optional `marks` fields on `WindowScreenshotResult`, and a third `options` argument on `ComputerUseHost.captureWindow`, which an existing host may ignore. Nothing changes for a host that does not declare `ocrMarks`. To turn it off set the host option `ocr: false` or `NAMZU_COMPUTER_USE_OCR=off`. An older native helper has no `ocr` op and falls back to `tesseract` or to no marks.
