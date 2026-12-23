---
"@namzu/computer-use": minor
---

A live input that is refused can now say which check refused it: `LiveInputOutcome` has an optional `check`, a fixed word such as `window_moved` or `element_popover`, which `cause` is too coarse to tell apart. A live click whose display changed scale is now refused as `visual_frame`, a picture that is no longer current, instead of `visual_owner`.

On macOS, a live click without a name in an ordinary window now looks again, within the same process, when the window moved or another of its windows came up before anything was sent, and then reports the window it went to. Such a click also no longer refuses a control that reports itself disabled, or one whose text or bounds change while it is read.
