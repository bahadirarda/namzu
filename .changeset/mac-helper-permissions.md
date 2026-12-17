---
"@namzu/computer-use": minor
"@namzu/desktop": patch
---

On macOS, Computer use can now show which permissions Namzu Computer Use still needs. Open the relevant System Settings pane and drag the helper there, or show it in Finder. You choose whether to grant each permission.

The new `readMacHelperPermissions()` function prepares the local helper and returns its application path and the current Accessibility and Screen Recording permissions. Checking does not request access or capture the screen.
