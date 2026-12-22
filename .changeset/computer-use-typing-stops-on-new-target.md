---
'@namzu/computer-use': minor
---

On macOS, typing now stops when its target changes instead of going on into whatever took the keyboard. This holds for every `type_text`, also outside live voice: the helper notes the window and focused field at the start, and stops before the next characters if either changes, if you press Escape, or if you click, scroll or type in that app. Your work in other apps no longer stops typing into a window in the background. The result says why it stopped and how many characters went out. A tab or a return in the text may move the focus, so the target is read again after one.
