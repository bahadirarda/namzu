---
'@namzu/sdk': minor
'@namzu/desktop': patch
---

Live voice now shows correct answers it used to replace or drop: "Yes, Safari is open", a file name such as `package.json`, and replies longer than the bar's limit, which are cut off. Claims of a finished action and written links are still refused, and the voice model is told its reply arrived only when you could see it.

`panelActionWarning(text, { observing: true })` is new: it treats "is open" or "is in front" as a description of a screen, not as a claim.
