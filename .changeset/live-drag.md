---
"@namzu/computer-use": minor
---

On macOS, `SubprocessComputerUseHost.liveInput` can now drag inside one window. Use the new `kind: 'drag'` input. It has a `path` of 2 to 32 points, in the same physical pixels as a live click. It also has `durations`, the milliseconds for each leg between two points: from 0 to 5000 each and at most 10000 in all, where 0 lets the helper set its own pace. It takes an optional `button` (`'left'` by default, or `'right'` or `'middle'`), `modifiers` held for the whole drag, `expiresAt`, `exclude` and `refuseApp`, as a click does.

The whole drag goes out as one helper request. The button goes down at the first point, moves through the others and comes up at the last, so a button is never left down between two requests. The events go to that window's app alone, so the person's pointer does not move. Every point must lie over the window a person sees at the first point, with nothing else covering it. A drag is checked like a live click: it is refused for an excluded or refused app, a locked screen, the person's own input, Escape, a secure field, or a macOS sign-in or consent window.

What a caller sees:

- `{ status: 'refused', cause: 'path' }`: a point is not over the same visible window as the first. Nothing was sent.
- `{ status: 'refused', cause: 'drag' }`: the path or the timing is outside the bounds above. Nothing was sent.
- `{ status: 'uncertain', cause }`: the drag stopped after its button went down. `cause` says why: `'drag_input'` for the person's own pointer, keys or Escape; `'drag_stopped'` for your `signal` ending while the drag ran; `'drag_cut'` for a change to the window, something of another app coming in front of the path, a secure field or the screen locking; `'drag_system'` for a drag-and-drop session of the system starting, such as a file picked up to go to another app (the helper also watches for one for a moment after the button came up). The button is always lifted before the answer comes back, and nothing is sent again. Drag-and-drop between apps or windows still needs a task. `{ status: 'uncertain' }` with no cause, as for other inputs, says nothing more.
- While a drag is under way, every other live input is refused with cause `'busy'`.
- The `signal` you pass stops a drag. Before its button goes down that answers `{ status: 'refused', cause: 'aborted' }`; while it runs, the helper lifts the button where it is and the answer is `uncertain` with `'drag_stopped'`, unless the drag had already finished, which answers `sent`. Either way `liveInput` waits for the helper's own answer, because until then the button may still be down.
- Every place along the path is checked against the windows of other apps at every layer (floating windows, panels, menus, notifications), before the button goes down and at each step.
- A drag ends a run of live clicks, so the next click counts as a single click again.

Also new: `liveDragShape(path, durations)`, which tells whether a path and its timing are within those bounds, the limits themselves as `LIVE_DRAG_MAX_POINTS`, `LIVE_DRAG_MAX_LEG_MS` and `LIVE_DRAG_MAX_TOTAL_MS`, and `LIVE_DRAG_STOPS`, the causes an uncertain drag can carry.

`LiveInputOutcome`'s `uncertain` member gains an optional `cause`. Existing inputs behave as before and never set it. If your code switches over every `LiveInput` kind and must handle all of them, add a case for `'drag'`.
