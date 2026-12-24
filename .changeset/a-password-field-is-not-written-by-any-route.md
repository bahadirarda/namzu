---
'@namzu/sdk': patch
---

`computer_use` no longer writes into a password field by the ways that got past its refusal. A value is
refused for a password field whether `ui_act` named it or `ui_do` chose it, in every application, not only in
a browser. Keys, as well as text, are refused in a password field of an allowed browser.

More fields are known to be password fields: a name written with an accelerator mark, a dotted capital I or
decomposed letters, a field whose automation id says it, and a field inside a control marked or typed as a
password, also after that region is opened by itself. A control an earlier read showed to be one stays one
until a whole read says otherwise. `ui_do` acts only on a control it offered its advisor.

Before it types, the tool reads the window's controls again when the focus may have moved since its last
read: after anything it sent, text included, after a new screenshot, and at the start of a turn. A call that
types twice can take one tree read longer each time, and typing that now reaches a password field fails with
"The focused field is protected. Nothing was typed." A password field found in focus stays refused while a
later read shows no focused control, and is no longer held against the next field once a read shows the focus
there.

A `ui_do` refused inside a batch says "This action was not sent." in place of "Nothing was done.".

A field is known to be a password field only by what the host reports: its state, role, name or automation id.
