---
'@namzu/desktop': patch
---

Start from scratch no longer leaves a stray `New project N` folder when the project cannot be opened (for example while the engine is disconnected), and an empty leftover from an earlier failure is reused, so the next project gets the lowest free number. A folder that holds any of your files is never removed or reused.
