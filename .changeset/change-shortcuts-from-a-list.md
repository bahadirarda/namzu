---
'@namzu/cli': minor
---

`/keybindings` now opens a searchable list of every action and its keys. Choose one and press the new key: it is written into your `keybindings.json`, whose comments and other entries stay untouched, and it works at once. A key another action already uses is refused before anything is saved, and "Remove custom binding" returns an action to its default. To edit the file yourself, as `/keybindings` did before, pick "Open the file" at the top of the list.

A chord in the file may now end in a letter alone, such as `"ctrl+x p"`.
