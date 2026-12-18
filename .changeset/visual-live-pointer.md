---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS the live Computer Use panel preserves the original screen pixel when aiming its virtual pointer. A spoken request for a visible label drawn inside a focused window can now send a single window-directed click even when the label has no accessibility press action. This requires the updated helper. The panel checks the label and window again and reports the observed change separately from dispatch. The optional host callback is off by default.
