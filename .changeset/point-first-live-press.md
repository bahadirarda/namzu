---
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS, a single live Full Access click now presses the point you asked for instead of first requiring a matching name in the app's accessibility tree. Links, checkboxes, icons, list rows, custom-drawn surfaces and controls with a longer or different name can be clicked, and moving your own mouse no longer stops the click. Your pointer stays where it is.

Full Access clicks are no longer refused because of a word in a button's name, such as “Save” or “Continue”. The voice assistant judges what the button does, in any interface language, and asks you first when pressing it would send, delete, pay, share or sign out. Password fields, system prompts and dialogs whose button does not match are still refused, and a changed window, a key press or Escape still stops the click. The assistant is now told whether its click was sent or refused; the next picture shows the effect.

Hosts can pass `pointerMovementIntervenes` to `SubprocessComputerUseHost` to decide whether plain pointer movement ends a turn. The default is unchanged.
