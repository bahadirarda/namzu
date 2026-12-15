---
'@namzu/cli': minor
---

New setting `computerUse.smallScreenshots` (Settings, Computer use: "Smaller screenshots"), on by default. With it on, the terminal app and Desktop send the model computer-use screenshots as JPEG when the picture is large and the JPEG is smaller, so each computer-use step uploads less; set it to `false` to always send PNG, as before. Computer use also tells the model in plain words when a click, drag, scroll or Enter/Tab/character key press changed nothing on the screen.
