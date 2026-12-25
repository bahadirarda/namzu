---
'@namzu/computer-use': minor
---

On macOS, with the Namzu helper present, typing now stops when its target changes instead of going on into whatever took the keyboard. This holds for every `type_text` the helper sends, also outside live voice: it notes the window and focused field at the start, and stops before the next characters if either changes, if you press Escape, or if you click or scroll in that app. Typing into a named window also stops if you type in that app, and your work in other apps does not stop it. Text for no named window also stops when another app comes to the front. A tab or a return in the text may move the focus, so the target is read again after one. The result says why typing stopped and how many characters went out.
