---
'@namzu/desktop': patch
'@namzu/cli': minor
'@namzu/computer-use': minor
---

The Denied apps list is kept in more places. A screen recording (Windows) now leaves out every
picture taken while a listed app is on the recorded display, and records nothing done in it. Where
the list cannot be read, no picture and nothing done is kept, and the recording says why. It reads the
list of the project the recording was started from. Adding
the first app to the list while a screen is being shared no longer ends the voice session: the
picture is held back until the list has been read, then goes on under the list on the same session.

`@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use`
exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.
