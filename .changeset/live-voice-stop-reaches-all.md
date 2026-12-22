---
'@namzu/desktop': patch
'@namzu/computer-use': minor
'@namzu/cli': patch
---

Live voice and screen control on macOS: a stop now reaches what was already on its way.

- A drop that is still being checked is taken back by Escape, your own input, or the end of voice. A release asked for while the pointer is still moving drops nothing.
- Nothing is pressed or scrolled after you pressed Escape or used the computer since it was asked for, or after what it needed held was let go.
- A safety check, or a command that fails while a key is held, lets go and stops what was planned with that key, so it cannot go out as plain typing.
- A request waiting in one session no longer runs in the next one, or inside a computer-use turn.
- Right-hand modifiers stay right-hand keys, both sides of one can be held, panels take presses only where they are seen, and a draft that may be partly typed says so.

For callers of `@namzu/computer-use`: the person activity read by `liveEscapes` can carry `scopes.wheel`, the wheel alone.
