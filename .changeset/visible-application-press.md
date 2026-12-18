---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

The standalone Computer Use bar on macOS now opens an app by pressing its verified, visible Dock icon. The virtual pointer shows where it acts without moving your mouse. If the target moves or the press is uncertain, the bar stops and does not retry. The macOS host exposes this operation as `pressApplicationIcon`.
