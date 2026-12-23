---
"@namzu/computer-use": patch
"@namzu/sdk": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, the computer tool reaches message boxes nested more deeply and captures a window at its own display scale. Protected fields no longer expose their values or accept direct writes. With `requireFocusedWindow`, a batch stops after `type_text` or `set_value` when a click, invoke or Return follows: check the draft first and send it in a separate call.
