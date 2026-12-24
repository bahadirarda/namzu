---
'@namzu/sdk': patch
---

`computer_use` no longer writes into a password field by the ways that got past its refusal. A value is
refused for a password field whether `ui_act` named it or `ui_do` chose it, in every application, not only in
a browser. Keys, as well as text, are refused in a password field of an allowed browser.

Before it types, the tool reads the window's controls again when the focus may have moved since its last
read: after a click, a key or a control action, after a tab or a line break in typed text, and at the start
of a turn. Such a call can take one tree read longer, and typing that now reaches a password field fails with
"The focused field is protected. Nothing was typed."

A field is known to be a password field only by what the host reports: its state, its role or its name.
