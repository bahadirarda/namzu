---
"@namzu/computer-use": minor
---

Live input on macOS (`SubprocessComputerUseHost.liveInput`) now does more of what a live voice session asks for. Everything new is optional: a caller that passes the same inputs as before compiles unchanged and gets the same result, except for the points under "What behaves differently".

New:

- A live click takes an optional `button`: `'left'` (the default), `'right'` or `'middle'`. The new `LiveButton` type names them. Right and middle clicks go to the window the same way, with the same checks, as a left click.
- A live click takes held modifiers: its `modifiers` is now `readonly LiveModifier[]` instead of `readonly []`, so a shift-click or a command-click goes out as one.
- A live click at the same point of the same window, with the same button, at most the double-click interval set in System Settings after the previous one, is sent as a double click, a third as a triple click, and so on, as a mouse counts on macOS. The count starts again after a live key, text or scroll that reaches the helper (sent or not), any other helper command that can act, a click the helper refuses, a change to the window, or the person's own input. An input that `liveInput` refuses before it reaches the helper, such as an unknown key name or a target the caller excludes, sends nothing, so the count goes on across it. Each command still sends exactly one press and one release, and nothing is ever sent twice.
- `LiveModifier` gains `'fn'`, so the fn (Globe) key can be held and combined like the others.
- A live `key` can be a modifier name on its own (`'shift'`, `'command'`, `'option'`, `'control'` or `'fn'`). The modifier is then pressed and released by itself.
- The live key names include `f13` to `f20` and `help`. So does the `key` action on macOS.

What behaves differently:

- A live `key` that is one character (`'z'`, `'?'`, `'ö'`) is now looked up on the keyboard layout selected when it is pressed, with the shift or option that layout needs for it. With command held, the layout's command keys decide, so shortcuts follow the layout too. On a US layout, lowercase letters, digits and the punctuation keys press the same keys as before. On other layouts the key now types the character it names: before, it pressed that character's position on a US keyboard. A single capital letter now types the capital: before, it typed the lowercase letter. A character that only the keypad types on that layout, such as a digit on a layout whose main keys type other digits, goes out on the keypad key; a character that a main key types never does. A character the selected layout has no key for is refused with cause `'key'` before anything is sent. Named keys such as `return` or `f5` keep their fixed codes.
- A click with modifiers is no longer refused with cause `'modifiers'`.
- When a secure text field, such as a password field, has the keyboard, a live key or text is refused with the new cause `'visual_secure'` instead of `'visual_input'`. If you turn causes into messages, map `'visual_secure'` so it does not tell the person that they are typing.
- An unknown `button` is refused with the new cause `'button'`.
- If your code reads `LiveInput` and switches over every `LiveModifier`, add a case for `'fn'`.
