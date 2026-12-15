---
'@namzu/cli': minor
---

New setting `computerUse.smallScreenshots` (Settings, Computer use: "Smaller screenshots"), on by default. Screenshots reach the model as JPEG when that is smaller than the PNG, so each computer-use step uploads less; set it to `false` to always send PNG. Computer use also tells the model in plain words when a click, scroll or key press changed nothing on the screen.
