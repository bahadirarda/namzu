---
'@namzu/desktop': patch
'@namzu/computer-use': minor
---

On a Mac you can now speak into any application. Set a key under Settings, Voice, "Dictate anywhere" (none is set), press it, talk, and press it again: what you said is typed at the caret of the app you are in, and into Namzu's own fields. A small pill at the bottom of the screen shows that it listens; it never takes the keyboard. Escape cancels. Return and Tab are never pressed and nothing is sent. Nothing is listened for in a password field. In a terminal, a remote desktop or an app that computer use may not work in, where you moved elsewhere meanwhile, or without Accessibility for Namzu Computer Use, the words go to the clipboard instead and the pill says so. Speech is recognised on the computer with the local voice model; a take ends by itself after two minutes.

`@namzu/computer-use` adds `createMacDictationHelper` with the types `MacDictationHelper`, `MacDictationTarget` and `MacDictationPlace`, and the Mac helper's `liveText` accepts a `dictation` token that types only into the field it names. The Mac helper is rebuilt on its next use.
