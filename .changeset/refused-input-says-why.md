---
'@namzu/computer-use': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

Live voice on macOS: an input that is not sent now says why and what to do instead. A button in a dialog is pressed by its name, typing in the bar makes it wait instead of looking like the screen changed, and a covered window, a running task, a protected app or your "Never" setting are each said as what they are.

For `@namzu/computer-use`: a live input refused by `refuseApp` now has the cause `app_keys` (keys and text) or `app` (everything else). Before, it was `owner`, which now means only that the window meant for the input is gone, covered or without the keyboard.
