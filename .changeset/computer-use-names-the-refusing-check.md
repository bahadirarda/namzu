---
"@namzu/computer-use": minor
---

A live input that is refused can now say which check refused it: `LiveInputOutcome` has an optional `check`, a fixed word such as `window_moved` or `element_popover`, which `cause` is too coarse to tell apart. A live click whose display changed scale is now refused as `visual_frame`, a picture that is no longer current, instead of `visual_owner`.
