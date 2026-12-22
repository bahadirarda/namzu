---
'@namzu/computer-use': minor
'@namzu/desktop': patch
---

On macOS, live voice no longer takes the keys it sends itself for yours. A shortcut such as select all, undo or a held modifier could stop the reply that sent it, with the model told that you had used the keyboard.

While a live voice session runs, the helper now listens for key presses and modifier changes to see which process posted each one: with a listen-only event tap where macOS already allows it, otherwise with AppKit's global event monitor. It asks for no new permission, reads only the kind of event and its source process, never the key or a character, changes nothing you type, and stops listening when the live session ends. Your own keys, and those of other programs, count as before. The session's record now says how a key was seen and what kind of key was sent, never which.

`LivePersonActivity` gains the optional `keys` and `sent` fields, with the `LivePersonKeys` and `LiveKeySent` types.
