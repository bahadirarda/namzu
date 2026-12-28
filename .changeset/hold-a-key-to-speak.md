---
'@namzu/desktop': patch
'@namzu/computer-use': minor
---

On a Mac you can also hold a key to speak into any application. Choose it under Settings, Voice, "Hold to dictate" (off until you choose): Right Command, Right Option, Right Control, Right Shift or Fn. Hold it, talk and let go. Tap it twice to keep talking, then press it once to end. Another key pressed while you hold it cancels, so shortcuts that use that key keep working. The keyboard is watched only while a key is chosen, with the Accessibility permission of Namzu Computer Use; no Input Monitoring is asked for, and of other keys it is read only that one went down, never which. While a password field holds the keyboard, macOS hides keys and nothing starts.

`@namzu/computer-use` adds `watchMacHoldKey`, `MAC_HOLD_KEYS` and the type `MacHoldKey`. The Mac helper is rebuilt on its next use.
