---
"@namzu/sdk": minor
---

Use the shared Turkish and English `panelTools` guard to decide which desktop tools a request may need. Computer Use hosts can now receive window lists and filtered control rows tied to a tool call, and choose whether to capture an image after an action on each turn. Existing callers keep the same capture behavior.

Foreground pointer actions now check focus and position from one fresh window list per step. A local recheck can reuse a renewed capture handle within a batch only when the window identity, geometry and image still match. If verification fails, input stops.

In foreground mode, Terminal screenshots no longer attach a control tree automatically. If the target window disappears, a follow-up capture stops without showing the rest of the desktop.

Foreground batches stop before sending keys or text after a mouse click. Check the focused field before sending the remaining input. After typing, verify the draft before a separate click, button press or Enter key, including Shift+Enter. The result identifies completed steps so callers can continue without repeating them.

The optional `onTiming` callback now reports when each step started relative to its tool call, whether it finished, and any delivery or retry verdict. For steps using the latest matching screenshot, `preparedFrameAgeMs` measures time since the SDK prepared that frame. These fields exclude text, key names and command arguments.
