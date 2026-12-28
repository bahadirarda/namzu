---
'@namzu/desktop': patch
'@namzu/computer-use': minor
---

The computer is muted while you speak into the app you are in, and its sound comes back when you stop, cancel or quit, also where the app or its helper is killed. Sound you change meanwhile stays as you set it, and an output that offers no control is left alone. "Mute other sound while dictating", on by default and shown once a key for speaking into other apps is chosen, turns it off. With "Voice sounds" on, such a take now also starts and ends with a short sound.

`DictationHelper` of `@namzu/computer-use` has two new optional calls, `quietSound` and `restoreSound`. The Mac helper is rebuilt for them on its next start, and the native Windows helper reports `sound` among its capabilities.
