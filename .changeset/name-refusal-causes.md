---
"@namzu/desktop": patch
---

When macOS blocks a live voice session's key, scroll or click because Accessibility is off for Namzu Computer Use, the model is now told so, and can tell the person which setting to turn on; before this it heard only that computer use was unavailable. A refusal because a secure text field holds the keyboard is no longer reported as the person typing. Both are recorded in the diagnostic log by a code word only.
