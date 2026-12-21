---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

A live voice session can now type and click the way the live session does.

`@namzu/computer-use`:
- `LiveInput` has two new kinds. `text` types Unicode text into the field that has the keyboard, so every keyboard layout and language types the same. `click` sends one left click, without a control name, to the window a person sees at the point.
- The macOS helper checks the same things as for a live key or press: the person's own input, Escape, a secure field such as a password, and that the window is still there. If typing stops partway, the result is `uncertain`, never a refusal.
- Code that switches over every `LiveInput` kind needs a case for each new kind.

`@namzu/desktop`: with Full access, a spoken request to write into a field no longer fails with "I couldn't verify the end of the draft" when the field cannot be read, as in a browser. The virtual pointer clicks the field and the text is typed there. A terminal keeps its own path. A click or text that may already have gone out is never sent again.

`@namzu/cli`: under Full access, the browser windows setting "Ask me" counts as answered for live keys and text. "Only look" still keeps both out of browsers.
