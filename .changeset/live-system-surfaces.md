---
"@namzu/computer-use": minor
---

On macOS, a live click or scroll now reaches everything a person sees at the point, not only ordinary app windows: menu bar items and the menu bar, the Dock, an open menu, a system panel such as Control Center, and notifications. Before this, such a point was in no window list and `liveInput` answered `{ status: 'refused', cause: 'owner' }`.

macOS itself is now asked which window takes a press at the point. A window an app draws, a menu bar item included, gets the click as its own mouse events. A menu row, a menu title or a Dock icon follows the person's real pointer, so it is pressed through accessibility instead, once. The person's pointer does not move and no app is brought to the front by the click itself. What a caller sees on such a surface:

- `refuseApp` is asked about each app involved: the one that owns the window, the one the item belongs to and, for a Dock icon, the app it opens. `exclude` covers their processes too. macOS sign-in and consent windows stay refused.
- A click with keys held or with the middle button on a menu row, a menu title or a Dock icon is refused with cause `'visual_surface'`, as is a right click where the control has no menu of its own.
- `sent` carries no `pid` there. Drags still need an ordinary window.

New: `SubprocessComputerUseHost.pressLiveSurface(press, signal)`, with the type `LiveSurfacePress`, presses such a surface by its point and visible name from inside a turn. It answers `{ status: 'window' }`, with nothing sent, when an ordinary window takes the press.

Secure keyboard input no longer stops a click, scroll or drag. macOS uses it to keep keys private, and any app in the background can hold it for as long as it likes, which made every live click fail. A live key or text is still refused with cause `'visual_secure'` when the app it goes to holds secure input, or when macOS does not say which app does.
