---
'@namzu/cli': minor
---

`/presets` keeps ten prompts or slash commands in numbered slots. Press a digit to send a slot (or write a new one into an empty slot), `n` to write one starting from what is in the box, `e` to edit and `d` to delete. `Ctrl+X P` opens the same list without losing a half-written message. Shell commands starting with `!` cannot be saved. The slots are stored in `presets.json` in the Namzu home; the action is `chat:presets` in the keybindings file.
