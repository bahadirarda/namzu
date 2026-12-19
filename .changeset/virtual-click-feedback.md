---
"@namzu/cli": patch
"@namzu/desktop": patch
"@namzu/sdk": minor
"@namzu/computer-use": minor
---

Live Computer Use can recognize a control opening or a delayed window change without repeating the click. The SDK exposes optional expansion state on live control rows and a `requireVisibleInvoke` option for hit-testing presses in focused windows. macOS hosts can report a visual press refused before dispatch through an optional `onRefused` callback. The desktop app shows a smaller virtual pointer with a brief press animation.
