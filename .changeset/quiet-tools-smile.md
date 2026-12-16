---
"@namzu/sdk": minor
---

Use the shared Turkish and English `panelTools` guard to decide which desktop tools a request may need. Computer Use hosts can now receive window lists and filtered control rows tied to a tool call, and choose whether to capture an image after an action on each turn. Existing callers keep the same capture behavior.

Foreground pointer actions now check focus and position from one fresh window list per step. A local recheck can reuse a renewed capture handle within a batch only when the window identity, geometry and image still match. If verification fails, input stops.

In foreground mode, Terminal screenshots no longer attach a control tree automatically. If the target window disappears, a follow-up capture stops without showing the rest of the desktop.
