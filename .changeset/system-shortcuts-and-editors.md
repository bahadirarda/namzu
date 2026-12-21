---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

With Full access on macOS, a live voice session can now open the system search, move between desktops, use shortcuts of macOS and of other apps, and type in code editors.

What works now:

- `computer.hotkey` with `spotlight`, `space_left` and `space_right`. The key comes from the person's own keyboard settings. `spotlight` ends with the search open, also when it was open before.
- A shortcut, a function key or a modifier on its own goes out as from a keyboard, so one that belongs to macOS or to another app works. It also works in an app that has no window open. Before, it reached only the app in front. Plain keys and text still go to that app only.
- Text and keys reach a panel that has the keyboard while another app stays in front, such as the system search. Before, they went to the app behind it.
- Text and keys work in editors without a terminal of their own, and in the Visual Studio Code family while its built-in terminal does not have the keyboard.

What stays closed:

- Terminals, remote desktops, denied apps and all other editors take no live text or keys. If an editor does not say what has the keyboard, nothing is typed. The `key` and `type_text` actions of Computer Use still never type in an editor.
- A shortcut that is turned off in the keyboard settings is refused.
- After a move to another desktop, or a search that did not open, clicks, keys and text planned on an older picture are not sent. The rest of a text is not typed when the keyboard has moved to another app or window.

What a caller has to do:

- `@namzu/sdk`: nothing, `liveKeyAllowed` answers as before. To allow the editors above, pass the new option `terminalChecked`, and send nothing to an app that the new `liveEditorMayHoldTerminal` names while its terminal has the keyboard. In `@namzu/computer-use`, passing that function as `mayHoldTerminal` does this check.
- `@namzu/computer-use`: code that switches over every `LiveInput` kind needs a case for the new kind `hotkey` (`LIVE_HOTKEYS`, `LiveHotkey`). The kinds `key` and `text` have two new options. `mayHoldTerminal` is refused with cause `visual_terminal`. `continues` marks the rest of a text, and is refused when another app or window has the keyboard.
- If you sign the macOS helper yourself, build it again. An older helper refuses all live text, keys and named shortcuts. Clicks, drags, scrolls and the other Computer Use actions work as before.
