---
"@namzu/computer-use": patch
"@namzu/sdk": patch
"@namzu/desktop": patch
---

Fixes for live voice input on macOS that could still reach the wrong place, or be refused without reason.

What changes for the person:

- A key or text stops if another process takes the keyboard partway, such as a save sheet the system runs.
- What was meant for the system search stays with it when the command does not say which picture it was planned on. After you close the search yourself, the next command from a new picture is no longer refused once first.
- A desktop switch that cannot be confirmed is answered as interrupted, so it is not tried again and does not move two desktops. Commands planned before it are not sent.
- A shortcut you interrupt before it goes out no longer makes the next commands look outdated.
- A shortcut's modifiers are no longer held down while an app is slow to answer. A password field, your own input and the deadline are checked again after that wait.
- An app that is slow to come to the front no longer loses the key or text meant for it.
- A click, key or text that comes while you hold a key or button waits until you let go, and is then skipped so that the model looks again. No quiet second is added after your input.
- Screen Sharing, VNC Viewer and other remote screen apps get no live keys, text or shortcuts.
- Ordinary typing and key presses that cannot be sent now say so, instead of leaving a gap and reporting success.

What a caller has to do:

- `@namzu/computer-use`: `liveInput` may answer a named desktop shortcut `uncertain` with cause `unchanged`, which means nothing moved. Any other `uncertain` desktop shortcut may have moved. A `desktop: true` on a sent key now also covers a switch that could not be confirmed. Build the macOS helper again if you sign it yourself.
- `@namzu/sdk`: nothing.
