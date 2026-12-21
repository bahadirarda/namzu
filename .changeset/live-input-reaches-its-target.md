---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Live voice input on macOS reaches the window it was meant for, or nothing.

What changes for the person:

- The helper looks again at who has the keyboard right before each key goes down. If that changed, or macOS does not say, the key is not sent.
- What is typed for the system search, its Return included, goes to that search or nowhere. A search that is already open is not closed and opened again.
- The rest of a long text stays in the same window.
- `space_left` and `space_right` succeed only when another desktop is really shown. The same change made with keys also makes older pictures outdated.
- Named shortcuts are refused while a denied app or a remote desktop has the keyboard, and during secure input.
- An interruption or Escape also stops a key, text or shortcut that is still waiting for the person to stop typing.
- A helper that is told to stop first releases every key it holds down.

Not recognised: the console of Xcode's debugger, a terminal package inside Sublime Text, and the debug console of the Visual Studio Code family count as editor text.

What a caller has to do:

- `@namzu/computer-use`: a key or text meant for the system search takes the new `search: true`. A reply of `sent` may carry `search: true` (the search has the keyboard) or `desktop: true` (another desktop is shown). `liveInput` takes a third argument, an `AbortSignal` that stops an input that has not gone out.
- `@namzu/sdk`: nothing. The new `liveShortcutAllowed` says whether a named shortcut may go out while an app has the keyboard.
- If you sign the macOS helper yourself, build it again. Live keys and text need the new helper; an older host keeps working with it as before.
