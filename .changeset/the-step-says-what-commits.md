---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Whether a `computer_use` step is put to a person before it runs is now decided by what the model declares, in any language. `ui_act`, `ui_do`, `mouse_click`, `key` and `type_text` take the optional `commits` field that `ui_named` already had: true when the step sends, deletes or pays.

- `commits: true` asks: for a control by ref, name or description, for a click at a point, for any key, and for typed text. Before, a control named in another language, a click at a point and Enter never asked.
- `commits: false` does not ask, even where the control's name holds a word such as "Close" or "Delete", or the key is Delete or Ctrl+W.
- In the desktop bar's shorthand, which cannot carry the field, the model is told to make a committing click or key as an ordinary `computer_use` call.
- The CLI's approval screen reads a step with `commits` as it reads one without.
- A step without `commits` is judged as before, by its key or by English and Turkish words in the control's name or the step's intent.
