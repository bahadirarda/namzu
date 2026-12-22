---
"@namzu/computer-use": minor
"@namzu/cli": minor
"@namzu/desktop": patch
---

With Full access on macOS, what the live voice model holds is now really down until it lets go, as with a keyboard and a mouse.

- `computer.hold` takes any key except Escape, not only modifiers, so space can be held while dragging to pan.
- `computer.drag` puts the button down at once, each move after it drags it, and `computer.release` drops it. Before, the whole drag was sent at the release.
- A move on its own now tells the app under it that a pointer is there, so controls that only show on hover can be used. The person's own pointer still does not move.
- A refused input now comes with one plain sentence saying why.

Only `computer.release` drops what was dragged, and only once the app has answered for the last step and no system drag-and-drop has begun. Every other way of letting go, a stop or an error among them, puts the button up where the drag began, so nothing is dropped.

Nothing stays down by accident. The helper lets everything go on the release command, when the session stops renewing it for 3 seconds, after 30 seconds without use, at Escape, at your own key, click, wheel or held button (a held mouse button also when you move your pointer), when the screen locks, the Mac sleeps, the desktop or displays change, the target window or keyboard goes away, a password field takes the keyboard, the connection ends, and whenever the helper stops. A helper that is force-killed or suspended cannot lift what it holds: press and release that key or button once.

For callers of `@namzu/computer-use`: `LiveInput` has the new kinds `hold`, `move` and `release`, and `key`, `click` and `scroll` accept `holding`. A `hold` names a `lease`, with `opens` for the first thing held under it. A `release` names the `lease` it lets go of and takes `drop`; it lifts nothing held under another lease, and its `sent` outcome carries `lost` when something had been let go before or not where asked. `liveEscapes` takes an optional lease to renew, and reports what that lease still holds. `right_shift`, `right_command`, `right_option` and `right_control` name the right-hand keys. Code that switches over every `LiveInput` kind needs the three new cases.
