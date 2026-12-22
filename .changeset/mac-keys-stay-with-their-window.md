---
'@namzu/computer-use': minor
'@namzu/desktop': patch
---

On macOS, text and keys for a window are no longer sent while the app's keyboard is in another of its windows; they are reported as not sent. Text with a tab or return stops if the app or window changes after it, and live voice typing that is sent in pieces stays in the field it started in. A live text that stops partway now says how many characters went out (`typed` on an `uncertain` `LiveInputOutcome`).
