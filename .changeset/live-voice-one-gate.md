---
'@namzu/desktop': patch
'@namzu/computer-use': minor
'@namzu/cli': minor
---

Live voice and screen control on macOS: everything that reaches an app now passes one last check at the moment it goes out, and everything already planned ends in one place when you stop.

- Presses and text changes made through Accessibility, and bringing an app forward, are held back by a stop, Escape or your own input just as keys and clicks are.
- A move that was cut short never counts as finished, and nothing is dropped where it was on its way.
- A modifier that is being held applies to the keys, clicks, scrolls and drags sent with it.
- A click or drag no longer starts while another mouse button is down for Namzu, and letting go does not release a key you are holding yourself, or a button you hold over the same window.
- A command that arrives after a stop, Escape, your own input, a failed drop or an unanswered request is skipped as outdated, unless it says it was planned on a picture from after. Asking again after an unanswered request also ends what was still waiting.
- A release from before a stop leaves a newer drag alone, and a move that was skipped no longer decides where the next click goes.
- A drag of the ordinary computer tool ends where it started if you press a key, a button or the wheel, press Escape or stop the task, and stopping a task also stops text that is still being typed.
- A warning about a draft shows as soon as it is given.
- A draft typed as a fallback goes only to the window that was checked. If you interrupt it, you are told to check the field.
- A panel that is being moved or replaced still takes presses at its old place until it has been redrawn, and the space between the old and new place stays usable.
- On a notched Mac the bar says "Mic waiting" and "Screen delayed" instead of "No mic" and "Screen paused" while they are only delayed.
- A default microphone changed while voice is starting is now followed.

For callers of `@namzu/computer-use`: `focusMacDraftAtPoint` also returns the `hwnd` and `pid` of the window it checked. A click or drag whose button cannot go down now fails with `input_not_sent`, and a drag that is interrupted fails with `input_partial`, instead of reporting success. On macOS, aborting a request that acts now stops it in the helper as well. A live move without a lease accepts `holding`, the lease whose held modifiers it relies on.

For callers of `@namzu/cli`: the live input method of its agent protocol accepts `holding` on a move without a lease.
